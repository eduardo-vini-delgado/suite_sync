import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { mergeMap, type Observable } from 'rxjs';
import { RESET_ON_SUCCESS, type TrackedRequest } from './rate-limit.guard.js';
import { RateLimitService } from './rate-limit.service.js';

/** Zera as chaves `resetOnSuccess` somente quando o handler não lança. */
@Injectable()
export class RateLimitResetInterceptor implements NestInterceptor {
  constructor(private readonly limiter: RateLimitService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<TrackedRequest>();

    return next.handle().pipe(
      mergeMap(async (value: unknown) => {
        await Promise.all(
          (request[RESET_ON_SUCCESS] ?? []).map(({ key, keyPrefix }) =>
            this.limiter.reset(key, keyPrefix),
          ),
        );
        return value;
      }),
    );
  }
}
