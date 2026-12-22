import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { PinoLogger } from 'nestjs-pino';
import { REDIS } from '../redis/redis.module.js';
import type { RateLimitResult } from './rate-limit.types.js';

// Janela fixa. O ramo `ttl < 0` repara uma chave que tenha ficado sem expiração.
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

@Injectable()
export class RateLimitService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly logger: PinoLogger,
  ) {}

  /** Fail-open: com o Redis indisponível a requisição é permitida. */
  async consume(
    key: string,
    max: number,
    windowSec: number,
    keyPrefix?: string,
  ): Promise<RateLimitResult> {
    try {
      const [count, ttl] = (await this.redis.eval(
        CONSUME_SCRIPT,
        1,
        key,
        windowSec,
      )) as [number, number];
      const allowed = count <= max;

      return {
        allowed,
        remaining: Math.max(0, max - count),
        retryAfterSeconds: allowed ? 0 : Math.max(1, ttl),
      };
    } catch (error) {
      this.logFailure(error, keyPrefix, 'Rate limit indisponível (fail-open)');
      return { allowed: true, remaining: max, retryAfterSeconds: 0 };
    }
  }

  async reset(key: string, keyPrefix?: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch (error) {
      this.logFailure(error, keyPrefix, 'Falha ao zerar o rate limit');
    }
  }

  // Nunca registrar a chave nem o erro inteiro: podem conter IP, hash ou senha.
  private logFailure(
    error: unknown,
    keyPrefix: string | undefined,
    message: string,
  ): void {
    const { name, message: reason } = error as Error;
    this.logger.error(
      { keyPrefix, errorName: name, errorMessage: reason },
      message,
    );
  }
}
