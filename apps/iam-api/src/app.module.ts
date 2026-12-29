import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { type Env, validateEnv } from './config/env.schema.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { RateLimitModule } from './shared/rate-limit/rate-limit.module.js';
import { RedisModule } from './shared/redis/redis.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    DatabaseModule,
    RedisModule,
    RateLimitModule,
    AuthModule,
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const isProd = config.get('NODE_ENV') === 'production';

        return {
          pinoHttp: {
            level: isProd ? 'info' : 'debug',
            redact: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.body.password',
            ],
            autoLogging: {
              // originalUrl: middlewares no Fastify podem reescrever req.url
              ignore: (req: IncomingMessage & { originalUrl?: string }) =>
                (req.originalUrl ?? req.url)?.split('?')[0] === '/health',
            },
            serializers: {
              // recebem o objeto já processado pelos serializers padrão do pino
              req: ({
                id,
                method,
                url,
                remoteAddress,
              }: Record<'id' | 'method' | 'url' | 'remoteAddress', unknown>) => ({
                id,
                method,
                url,
                remoteAddress,
              }),
              res: ({ statusCode }: { statusCode: number }) => ({ statusCode }),
            },
            customLogLevel: (
              _req: IncomingMessage,
              res: ServerResponse,
              err?: Error,
            ) => {
              if (err || res.statusCode >= 500) return 'error';
              if (res.statusCode >= 400) return 'warn';
              return 'info';
            },
            transport: isProd
              ? undefined
              : {
                target: 'pino-pretty',
                options: { singleLine: true, colorize: true },
              },
          },
        };
      },
    }),
  ],
  controllers: [HealthController],
})
export class AppModule { }