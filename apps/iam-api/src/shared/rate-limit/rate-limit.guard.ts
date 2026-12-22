import { createHash } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Env } from '../../config/env.schema.js';
import { RATE_LIMIT_RULES, RATE_LIMIT_SKIP } from './rate-limit.decorators.js';
import { RateLimitService } from './rate-limit.service.js';
import type { RateLimitRequest, RateLimitRule } from './rate-limit.types.js';

export const RESET_ON_SUCCESS = Symbol('RATE_LIMIT_RESET_ON_SUCCESS');

export interface ResetEntry {
  key: string;
  keyPrefix: string;
}

export type TrackedRequest = RateLimitRequest & {
  [RESET_ON_SUCCESS]?: ResetEntry[];
};

const DEFAULT_RULES: RateLimitRule[] = [
  { tier: 'GLOBAL', keyPrefix: 'global' },
];

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimitService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(RATE_LIMIT_SKIP, targets)) {
      return true;
    }

    const rules =
      this.reflector.getAllAndOverride<RateLimitRule[] | undefined>(
        RATE_LIMIT_RULES,
        targets,
      ) ?? DEFAULT_RULES;
    const http = context.switchToHttp();
    const request = http.getRequest<TrackedRequest>();
    const toReset: ResetEntry[] = [];

    // Em série e parando no primeiro bloqueio: um IP bloqueado não cria chaves.
    for (const rule of rules) {
      const key = this.buildKey(rule, request);
      if (!key) continue;

      const result = await this.limiter.consume(
        key,
        this.config.get(`RATE_LIMIT_${rule.tier}_MAX`, { infer: true }),
        this.config.get(`RATE_LIMIT_${rule.tier}_WINDOW_SEC`, { infer: true }),
        rule.keyPrefix,
      );

      if (!result.allowed) {
        http
          .getResponse<{ header(name: string, value: number): unknown }>()
          .header('Retry-After', result.retryAfterSeconds);
        throw new HttpException(
          { message: 'Muitas tentativas. Tente novamente mais tarde.' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      if (rule.resetOnSuccess) {
        toReset.push({ key, keyPrefix: rule.keyPrefix });
      }
    }

    request[RESET_ON_SUCCESS] = toReset;
    return true;
  }

  private buildKey(
    rule: RateLimitRule,
    request: RateLimitRequest,
  ): string | undefined {
    if (!rule.identifier) return `${rule.keyPrefix}:ip:${request.ip}`;

    const identifier = rule.identifier(request);
    if (identifier === undefined) return undefined;

    const digest = createHash('sha256').update(identifier).digest('hex');
    return `${rule.keyPrefix}:ip-id:${request.ip}:${digest}`;
  }
}
