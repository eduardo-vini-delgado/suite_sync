import { SetMetadata } from '@nestjs/common';
import type { RateLimitRule } from './rate-limit.types.js';

export const RATE_LIMIT_RULES = 'rate-limit:rules';
export const RATE_LIMIT_SKIP = 'rate-limit:skip';

/** Substitui a regra GLOBAL na rota. As regras são avaliadas na ordem dada. */
export const RateLimit = (rules: RateLimitRule | RateLimitRule[]) =>
  SetMetadata(RATE_LIMIT_RULES, [rules].flat());

export const SkipRateLimit = () => SetMetadata(RATE_LIMIT_SKIP, true);
