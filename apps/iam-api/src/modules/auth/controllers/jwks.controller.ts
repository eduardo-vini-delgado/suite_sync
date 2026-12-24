import { Controller, Get, Header } from '@nestjs/common';
import { TokenService } from '../services/token.service.js';

@Controller('.well-known')
export class JwksController {
  constructor(private readonly tokens: TokenService) {}

  @Get('jwks.json')
  @Header(
    'Cache-Control',
    'public, max-age=300, stale-while-revalidate=60, stale-if-error=86400',
  )
  jwks() {
    return this.tokens.getJwks();
  }
}
