import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { PinoLogger } from 'nestjs-pino';
import { RateLimitService } from '../src/shared/rate-limit/rate-limit.service.js';
import { createRedisClient } from '../src/shared/redis/redis.client.js';
import { deleteKeys, waitForRedis } from './redis-helpers.js';

describe('RateLimitService (Redis)', () => {
  const prefix = `int:${randomUUID()}`;
  const logger = { error: vi.fn() };
  let redis: Redis;
  let service: RateLimitService;

  beforeAll(async () => {
    redis = createRedisClient(process.env.REDIS_URL!);
    await waitForRedis(redis);
    service = new RateLimitService(redis, logger as unknown as PinoLogger);
  });

  afterAll(async () => {
    await deleteKeys(redis, `${prefix}:*`);
    await redis.quit();
  });

  afterEach(() => {
    // Um fail-open aqui invalidaria o teste.
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('permite exatamente max em chamadas concorrentes', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        service.consume(`${prefix}:concurrent`, 5, 60),
      ),
    );

    expect(results.filter((result) => result.allowed)).toHaveLength(5);
  });

  it('cria o TTL na primeira chamada e não o renova', async () => {
    const key = `${prefix}:ttl`;
    await service.consume(key, 5, 60);
    expect(await redis.ttl(key)).toBeGreaterThan(58);

    await redis.expire(key, 10);
    await service.consume(key, 5, 60);

    expect(await redis.ttl(key)).toBeLessThanOrEqual(10);
  });

  it('volta a permitir quando a janela expira', async () => {
    const key = `${prefix}:expire`;
    await service.consume(key, 1, 1);
    expect((await service.consume(key, 1, 1)).allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    expect((await service.consume(key, 1, 1)).allowed).toBe(true);
  });

  it('reset libera na hora', async () => {
    const key = `${prefix}:reset`;
    await service.consume(key, 1, 60);

    await service.reset(key);

    expect((await service.consume(key, 1, 60)).allowed).toBe(true);
  });
});
