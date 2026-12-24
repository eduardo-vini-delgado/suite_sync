import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { RateLimit } from '../../../shared/rate-limit/rate-limit.decorators.js';
import { ZodValidationPipe } from '../../../shared/pipes/zod-validation.pipe.js';
import { AuthService } from '../services/auth.service.js';
import { type LoginDto, loginSchema } from '../dto/login.dto.js';
import { loginIdentifier } from '../login-identifier.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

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
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto) {
    const result = await this.auth.login(dto);

    return { message: 'Login realizado com sucesso', ...result };
  }
}
