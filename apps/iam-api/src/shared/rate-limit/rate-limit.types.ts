export type RateLimitTier = 'GLOBAL' | 'STRICT_IP' | 'STRICT_ACCOUNT';

/** O que o guard enxerga da requisição. O corpo ainda não passou pelos pipes. */
export interface RateLimitRequest {
  ip: string;
  body?: unknown;
}

export interface RateLimitRule {
  tier: RateLimitTier;
  keyPrefix: string;
  /** Ausente: chave só por IP. Retornando `undefined`, a regra é ignorada. */
  identifier?: (request: RateLimitRequest) => string | undefined;
  resetOnSuccess?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}
