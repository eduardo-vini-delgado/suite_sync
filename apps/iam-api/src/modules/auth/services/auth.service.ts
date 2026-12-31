import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import type { Env } from '../../../config/env.schema.js';
import {
  BranchesService,
  type BranchSummary,
} from '../../branches/branches.service.js';
import type { UserCredentials } from '../../users/users.service.js';
import { UsersService } from '../../users/users.service.js';
import type { LoginDto } from '../dto/login.dto.js';
import { readBearerToken } from '../helpers/bearer-token.js';
import {
  formatRefreshToken,
  generateRefreshToken,
  hashTokenPart,
  parseRefreshToken,
  rotateRefreshToken,
} from '../helpers/refresh-token.js';
import { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import type {
  AccessTokenResult,
  PreAuthClaims,
  PreAuthTokenResult,
} from './token.types.js';

export interface AuthenticatedUser {
  id: string;
  username: string;
  mustChangePassword: boolean;
}

/** Vai no cookie, nunca no corpo da resposta. */
export interface IssuedRefreshToken {
  token: string;
  maxAgeSec: number;
}

export interface SessionResult extends AccessTokenResult {
  user: AuthenticatedUser;
  branch: BranchSummary;
}

/** Etapa 1: a senha foi provada, mas ainda não há sessão. */
export interface LoginResult extends PreAuthTokenResult {
  user: AuthenticatedUser;
  branches: BranchSummary[];
}

export interface SelectBranchResult extends SessionResult {
  refresh: IssuedRefreshToken;
}

export interface RefreshResult extends SessionResult {
  /** Ausente dentro da janela de tolerância: o cookie não muda. */
  refresh?: IssuedRefreshToken;
}

const invalidSession = () =>
  new UnauthorizedException({ message: 'Sessão inválida ou expirada' });

const invalidPreAuth = () =>
  new UnauthorizedException({
    message: 'Autenticação expirada ou inválida. Faça login novamente.',
  });

const toAuthenticatedUser = (user: UserCredentials): AuthenticatedUser => ({
  id: user.id,
  username: user.username,
  mustChangePassword: user.mustChangePassword,
});

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly branches: BranchesService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: PinoLogger,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    // Antes das credenciais: com o Redis fora, senha certa e errada respondem
    // igual, e o rate limit (fail-open) não vira um oráculo de senha.
    await this.sessions.assertWritable();

    const user = await this.users.findByIdentifier(dto.identifier);

    // Sempre exatamente um verify, mesmo sem usuário: nenhum retorno antes dele.
    const hash = user?.passwordHash ?? this.passwords.dummyHash;
    const passwordOk = await this.passwords.verify(hash, dto.password);

    if (!user || !passwordOk || !user.isActive) {
      throw new UnauthorizedException({ message: 'Credenciais inválidas' });
    }

    const branches = await this.branches.listActiveByUserId(user.id);
    if (branches.length === 0) {
      throw new ForbiddenException({
        message: 'Usuário sem filial ativa. Procure o administrador.',
      });
    }

    const preAuth = await this.tokens.issuePreAuthToken(user.id);

    return { ...preAuth, user: toAuthenticatedUser(user), branches };
  }

  /** Etapa 2: é aqui que a sessão única passa a valer. */
  async selectBranch(
    authorization: string | undefined,
    branchId: string,
  ): Promise<SelectBranchResult> {
    const claims = await this.readPreAuth(authorization);
    await this.sessions.assertWritable();

    const user = await this.users.findById(claims.sub);
    if (!user?.isActive) throw invalidPreAuth();

    // Antes de consumir o token: o usuário pode escolher outra filial.
    const branch = await this.branches.findActiveByUserAndBranch(
      user.id,
      branchId,
    );
    if (!branch) {
      throw new ForbiddenException({
        message: 'Acesso à filial não permitido',
      });
    }

    const refresh = generateRefreshToken();
    const ttlSec = this.config.get('REFRESH_TOKEN_TTL_SEC', { infer: true });
    const created = await this.sessions.create(
      {
        sid: refresh.sid,
        userId: user.id,
        branchId: branch.id,
        familyHash: hashTokenPart(refresh.family),
        tokenHash: hashTokenPart(refresh.secret),
      },
      ttlSec,
      {
        jti: claims.jti,
        // O marcador só precisa durar enquanto o token ainda seria aceito.
        ttlSec: Math.max(1, Math.ceil(claims.exp - Date.now() / 1000)),
      },
    );
    if (!created) throw invalidPreAuth();

    // Só assina depois de a sessão ser gravada.
    const token = await this.tokens.issueAccessToken(
      user,
      refresh.sid,
      branch.id,
    );

    return {
      ...token,
      user: toAuthenticatedUser(user),
      branch,
      refresh: { token: formatRefreshToken(refresh), maxAgeSec: ttlSec },
    };
  }

  async refresh(cookie: string | undefined): Promise<RefreshResult> {
    const current = parseRefreshToken(cookie);
    if (!current) throw invalidSession();

    const { sid } = current;
    const familyHash = hashTokenPart(current.family);
    const stored = await this.sessions.findSession(sid, familyHash);
    if (!stored) throw invalidSession();

    const { userId, branchId } = stored;
    // Sessão anterior à seleção de filial: não há como inferir a filial.
    if (!branchId) {
      await this.sessions.revoke(sid, familyHash);
      throw invalidSession();
    }

    // O banco é consultado antes de rotacionar: uma falha dele não consome o token.
    const user = await this.users.findById(userId);
    if (!user?.isActive) {
      await this.sessions.revoke(sid, familyHash);
      throw invalidSession();
    }

    const branch = await this.branches.findActiveByUserAndBranch(
      userId,
      branchId,
    );
    if (!branch) {
      await this.sessions.revoke(sid, familyHash);
      throw invalidSession();
    }

    const next = rotateRefreshToken(current);
    const result = await this.sessions.rotate(
      {
        sid,
        userId,
        familyHash,
        tokenHash: hashTokenPart(current.secret),
        newTokenHash: hashTokenPart(next.secret),
      },
      this.config.get('REFRESH_REUSE_GRACE_SEC', { infer: true }),
    );

    if (result.status === 'reuse') {
      this.logger.warn(
        { userId, sid },
        'Reuso de refresh token: sessão revogada',
      );
    }
    if (result.status === 'reuse' || result.status === 'invalid') {
      throw invalidSession();
    }

    const token = await this.tokens.issueAccessToken(user, sid, branchId);
    const session = { ...token, user: toAuthenticatedUser(user), branch };
    // Resta só 'grace': 'reuse' e 'invalid' já lançaram.
    if (result.status !== 'rotated') return session;

    return {
      ...session,
      refresh: {
        token: formatRefreshToken(next),
        maxAgeSec: Math.ceil(result.ttlMs / 1000),
      },
    };
  }

  /** Idempotente: sem token válido ou sem sessão não há o que revogar. */
  async logout(cookie: string | undefined): Promise<void> {
    const token = parseRefreshToken(cookie);
    if (!token) return;

    await this.sessions.revoke(token.sid, hashTokenPart(token.family));
  }

  private async readPreAuth(
    authorization: string | undefined,
  ): Promise<PreAuthClaims> {
    const token = readBearerToken(authorization);
    if (!token) throw invalidPreAuth();

    try {
      return await this.tokens.verifyPreAuthToken(token);
    } catch {
      throw invalidPreAuth();
    }
  }
}
