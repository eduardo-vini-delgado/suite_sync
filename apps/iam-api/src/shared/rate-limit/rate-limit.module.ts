import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { RateLimitGuard } from './rate-limit.guard.js';
import { RateLimitResetInterceptor } from './rate-limit.interceptor.js';
import { RateLimitService } from './rate-limit.service.js';

@Module({
  providers: [
    RateLimitService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_INTERCEPTOR, useClass: RateLimitResetInterceptor },
  ],
})
export class RateLimitModule {}
