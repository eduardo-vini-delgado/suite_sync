import type { Redis } from 'ioredis';
import type { PinoLogger } from 'nestjs-pino';
import { RateLimitService } from './rate-limit.service.js';

describe('RateLimitService', () => {
  const redis = { eval: vi.fn(), del: vi.fn() };
  const logger = { error: vi.fn() };
  const service = new RateLimitService(
    redis as unknown as Redis,
    logger as unknown as PinoLogger,
  );

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('permite até max', async () => {
    redis.eval.mockResolvedValue([3, 40]);

    await expect(service.consume('k', 3, 60)).resolves.toStrictEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, 'k', 60);
  });

  it('bloqueia acima de max', async () => {
    redis.eval.mockResolvedValue([4, 40]);

    await expect(service.consume('k', 3, 60)).resolves.toStrictEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 40,
    });
  });

  it('nunca devolve Retry-After menor que 1 ao bloquear', async () => {
    redis.eval.mockResolvedValue([4, 0]);

    const result = await service.consume('k', 3, 60);

    expect(result.retryAfterSeconds).toBe(1);
  });

  it('reset apaga a chave', async () => {
    await service.reset('k');

    expect(redis.del).toHaveBeenCalledWith('k');
  });

  it('fail-open: permite e registra erro sem chave nem argumentos', async () => {
    const error = Object.assign(new Error('fora do ar'), {
      command: { args: ['segredo'] },
    });
    redis.eval.mockRejectedValue(error);

    await expect(
      service.consume('chave-sensivel', 3, 60, 'auth:login'),
    ).resolves.toStrictEqual({
      allowed: true,
      remaining: 3,
      retryAfterSeconds: 0,
    });
    expect(logger.error).toHaveBeenCalledWith(
      {
        keyPrefix: 'auth:login',
        errorName: 'Error',
        errorMessage: 'fora do ar',
      },
      expect.any(String),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(
      /chave-sensivel|segredo/,
    );
  });

  it('reset não lança com o Redis fora', async () => {
    redis.del.mockRejectedValue(new Error('fora do ar'));

    await expect(service.reset('k')).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledOnce();
  });
});
