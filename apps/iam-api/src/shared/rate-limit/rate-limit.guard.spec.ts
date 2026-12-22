import { type ExecutionContext, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Env } from '../../config/env.schema.js';
import { RateLimit, SkipRateLimit } from './rate-limit.decorators.js';
import {
  RateLimitGuard,
  RESET_ON_SUCCESS,
  type TrackedRequest,
} from './rate-limit.guard.js';
import type { RateLimitService } from './rate-limit.service.js';

const ALLOWED = { allowed: true, remaining: 1, retryAfterSeconds: 0 };
const BLOCKED = { allowed: false, remaining: 0, retryAfterSeconds: 42 };

class Routes {
  plain() {}

  @SkipRateLimit()
  skipped() {}

  @RateLimit({ tier: 'STRICT_IP', keyPrefix: 'one' })
  single() {}

  @RateLimit([
    { tier: 'STRICT_IP', keyPrefix: 'p' },
    {
      tier: 'STRICT_ACCOUNT',
      keyPrefix: 'p',
      identifier: (request) => request.body as string | undefined,
      resetOnSuccess: true,
    },
  ])
  double() {}
}

describe('RateLimitGuard', () => {
  const limiter = { consume: vi.fn() };
  const header = vi.fn();
  const limits: Record<string, number> = {
    RATE_LIMIT_GLOBAL_MAX: 120,
    RATE_LIMIT_GLOBAL_WINDOW_SEC: 60,
    RATE_LIMIT_STRICT_IP_MAX: 20,
    RATE_LIMIT_STRICT_IP_WINDOW_SEC: 61,
    RATE_LIMIT_STRICT_ACCOUNT_MAX: 5,
    RATE_LIMIT_STRICT_ACCOUNT_WINDOW_SEC: 900,
  };
  const guard = new RateLimitGuard(
    new Reflector(),
    limiter as unknown as RateLimitService,
    { get: (key: string) => limits[key] } as unknown as ConfigService<
      Env,
      true
    >,
  );

  const run = (handler: keyof Routes, request: TrackedRequest) =>
    guard.canActivate({
      getHandler: () => Routes.prototype[handler],
      getClass: () => Routes,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ header }),
      }),
    } as unknown as ExecutionContext);

  beforeEach(() => {
    vi.resetAllMocks();
    limiter.consume.mockResolvedValue(ALLOWED);
  });

  it('@SkipRateLimit não consome', async () => {
    await expect(run('skipped', { ip: '1.1.1.1' })).resolves.toBe(true);
    expect(limiter.consume).not.toHaveBeenCalled();
  });

  it('sem decorator aplica só o GLOBAL', async () => {
    await run('plain', { ip: '1.1.1.1' });

    expect(limiter.consume.mock.calls).toStrictEqual([
      ['global:ip:1.1.1.1', 120, 60, 'global'],
    ]);
  });

  it('@RateLimit substitui o GLOBAL e aceita uma regra', async () => {
    await run('single', { ip: '1.1.1.1' });

    expect(limiter.consume.mock.calls).toStrictEqual([
      ['one:ip:1.1.1.1', 20, 61, 'one'],
    ]);
  });

  it('monta a chave por conta com hash e marca para reset', async () => {
    const request: TrackedRequest = { ip: '1.1.1.1', body: 'maria' };

    await run('double', request);

    const [ipKey, accountKey] = limiter.consume.mock.calls.map(
      ([key]) => key as string,
    );
    expect(ipKey).toBe('p:ip:1.1.1.1');
    expect(accountKey).toMatch(/^p:ip-id:1\.1\.1\.1:[0-9a-f]{64}$/);
    expect(accountKey).not.toContain('maria');
    expect(request[RESET_ON_SUCCESS]).toStrictEqual([
      { key: accountKey, keyPrefix: 'p' },
    ]);
  });

  it('ignora a regra sem identificador', async () => {
    await run('double', { ip: '1.1.1.1' });

    expect(limiter.consume).toHaveBeenCalledOnce();
  });

  it('para no primeiro bloqueio e responde 429 com Retry-After', async () => {
    limiter.consume.mockResolvedValue(BLOCKED);

    const error = await run('double', { ip: '1.1.1.1', body: 'maria' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toStrictEqual({
      message: 'Muitas tentativas. Tente novamente mais tarde.',
    });
    expect(header).toHaveBeenCalledWith('Retry-After', 42);
    expect(limiter.consume).toHaveBeenCalledOnce();
  });
});
