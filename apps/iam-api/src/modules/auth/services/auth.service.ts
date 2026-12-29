import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import type { Env } from '../../../config/env.schema.js';
import type { UserCredentials } from '../../users/users.service.js';
import { UsersService } from '../../users/users.service.js';
import type { LoginDto } from '../dto/login.dto.js';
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
import type { AccessTokenResult } from './token.types.js';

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
}

export interface LoginResult extends SessionResult {
  refresh: IssuedRefreshToken;
}

export interface RefreshResult extends SessionResult {
  /** Ausente dentro da janela de tolerância: o cookie não muda. */
  refresh?: IssuedRefreshToken;
}

const invalidSession = () =>
  new UnauthorizedException({ message: 'Sessão inválida ou expirada' });

const toAuthenticatedUser = (user: UserCredentials): AuthenticatedUser => ({
  id: user.id,
  username: user.username,
  mustChangePassword: user.mustChangePassword,
});

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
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

    const refresh = generateRefreshToken();
    const ttlSec = this.config.get('REFRESH_TOKEN_TTL_SEC', { infer: true });
    await this.sessions.create(
      {
        sid: refresh.sid,
        userId: user.id,
        familyHash: hashTokenPart(refresh.family),
        tokenHash: hashTokenPart(refresh.secret),
      },
      ttlSec,
    );

    // Só assina depois de a senha ser verificada e a sessão gravada.
    const token = await this.tokens.issueAccessToken(user, refresh.sid);

    return {
      ...token,
      user: toAuthenticatedUser(user),
      refresh: { token: formatRefreshToken(refresh), maxAgeSec: ttlSec },
    };
  }

  async refresh(cookie: string | undefined): Promise<RefreshResult> {
    const current = parseRefreshToken(cookie);
    if (!current) throw invalidSession();

    const { sid } = current;
    const familyHash = hashTokenPart(current.family);
    const userId = await this.sessions.findUserId(sid, familyHash);
    if (!userId) throw invalidSession();

    // O banco é consultado antes de rotacionar: uma falha dele não consome o token.
    const user = await this.users.findById(userId);
    if (!user?.isActive) {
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

    const token = await this.tokens.issueAccessToken(user, sid);
    const session = { ...token, user: toAuthenticatedUser(user) };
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
}
