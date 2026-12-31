import {
  Body,
  Controller,
  Header,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.schema.js';
import { RateLimit } from '../../../shared/rate-limit/rate-limit.decorators.js';
import { ZodValidationPipe } from '../../../shared/pipes/zod-validation.pipe.js';
import {
  AuthService,
  type IssuedRefreshToken,
  type RefreshResult,
} from '../services/auth.service.js';
import { type LoginDto, loginSchema } from '../dto/login.dto.js';
import {
  type SelectBranchDto,
  selectBranchSchema,
} from '../dto/select-branch.dto.js';
import { loginIdentifier } from '../helpers/login-identifier.js';
import {
  clearRefreshCookie,
  readCookie,
  type RefreshCookieOptions,
  serializeRefreshCookie,
} from '../helpers/refresh-cookie.js';

interface CookieRequest {
  headers: { cookie?: string };
}

interface AuthorizationRequest {
  headers: { authorization?: string };
}

interface CookieReply {
  header(name: string, value: string): unknown;
}

@Controller('auth')
export class AuthController {
  private readonly cookie: RefreshCookieOptions;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    this.cookie = {
      name: config.get('REFRESH_COOKIE_NAME', { infer: true }),
      sameSite: config.get('REFRESH_COOKIE_SAMESITE', { infer: true }),
      secure: config.get('COOKIE_SECURE', { infer: true }),
    };
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit([
    { tier: 'STRICT_IP', keyPrefix: 'auth:login' },
    {
      tier: 'STRICT_ACCOUNT',
      keyPrefix: 'auth:login',
      identifier: loginIdentifier,
      resetOnSuccess: true,
    },
  ])
  async login(@Body(new ZodValidationPipe(loginSchema)) dto: LoginDto) {
    const body = await this.auth.login(dto);

    return { message: 'Selecione a filial para continuar', ...body };
  }

  // Sem @RateLimit: vale o tier GLOBAL, já que o token é assinado.
  @Post('select-branch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async selectBranch(
    @Req() request: AuthorizationRequest,
    @Body(new ZodValidationPipe(selectBranchSchema)) dto: SelectBranchDto,
    @Res({ passthrough: true }) reply: CookieReply,
  ) {
    // O refresh token é separado antes de montar o corpo: só vai no cookie.
    const { refresh, ...body } = await this.auth.selectBranch(
      request.headers.authorization,
      dto.branchId,
    );
    this.setRefreshCookie(reply, refresh);

    return { message: 'Login realizado com sucesso', ...body };
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async refresh(
    @Req() request: CookieRequest,
    @Res({ passthrough: true }) reply: CookieReply,
  ) {
    let result: RefreshResult;
    try {
      result = await this.auth.refresh(this.readRefreshCookie(request));
    } catch (error) {
      // Só o 401 limpa o cookie: num 503 o cliente precisa dele para repetir.
      if (error instanceof UnauthorizedException) this.clearCookie(reply);
      throw error;
    }

    const { refresh, ...body } = result;
    if (refresh) this.setRefreshCookie(reply, refresh);

    return body;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: CookieRequest,
    @Res({ passthrough: true }) reply: CookieReply,
  ): Promise<void> {
    await this.auth.logout(this.readRefreshCookie(request));
    this.clearCookie(reply);
  }

  private readRefreshCookie({ headers }: CookieRequest): string | undefined {
    return readCookie(headers.cookie, this.cookie.name);
  }

  private setRefreshCookie(
    reply: CookieReply,
    { token, maxAgeSec }: IssuedRefreshToken,
  ): void {
    reply.header(
      'Set-Cookie',
      serializeRefreshCookie(this.cookie, token, maxAgeSec),
    );
  }

  private clearCookie(reply: CookieReply): void {
    reply.header('Set-Cookie', clearRefreshCookie(this.cookie));
  }
}
