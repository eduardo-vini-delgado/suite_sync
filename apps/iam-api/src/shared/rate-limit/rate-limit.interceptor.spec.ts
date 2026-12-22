import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { RESET_ON_SUCCESS } from './rate-limit.guard.js';
import { RateLimitResetInterceptor } from './rate-limit.interceptor.js';
import type { RateLimitService } from './rate-limit.service.js';

describe('RateLimitResetInterceptor', () => {
  const limiter = { reset: vi.fn() };
  const interceptor = new RateLimitResetInterceptor(
    limiter as unknown as RateLimitService,
  );
  const request = { [RESET_ON_SUCCESS]: [{ key: 'k', keyPrefix: 'p' }] };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const run = (next: CallHandler) =>
    lastValueFrom(interceptor.intercept(context, next));

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('zera no sucesso', async () => {
    await expect(run({ handle: () => of('ok') })).resolves.toBe('ok');
    expect(limiter.reset).toHaveBeenCalledWith('k', 'p');
  });

  it('não zera quando o handler lança', async () => {
    const next = { handle: () => throwError(() => new Error('401')) };

    await expect(run(next)).rejects.toThrow('401');
    expect(limiter.reset).not.toHaveBeenCalled();
  });
});
