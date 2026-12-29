import { randomBytes, randomInt } from 'node:crypto';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createLocalJWKSet, decodeJwt, jwtVerify } from 'jose';
import type { Redis } from 'ioredis';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.schema.js';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import {
  type Database,
  DRIZZLE,
} from '../src/shared/database/database.module.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { deleteKeys, waitForRedis } from './redis-helpers.js';
import { usersFixture } from './users-fixture.js';

describe('POST /auth/login (PostgreSQL)', () => {
  const suffix = randomBytes(6).toString('hex');
  const username = `INT_AUTH_${suffix.toUpperCase()}`;
  const email = `int.auth.${suffix}@example.com`;
  const inactive = `INT_OFF_${suffix.toUpperCase()}`;
  const forced = `INT_MCP_${suffix.toUpperCase()}`;
  const password = randomBytes(16).toString('hex');

  // IPs próprios por execução, para não herdar contadores de execuções anteriores.
  const net = `10.${randomInt(256)}.${randomInt(256)}`;

  let app: NestFastifyApplication;
  let redis: Redis;
  let id: string;
  const userIds: string[] = [];
  const fixture = usersFixture(() => app.get<Database>(DRIZZLE));

  const login = (identifier: string, secret: string, ip = `${net}.1`) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier, password: secret },
      remoteAddress: ip,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ logger: false, trustProxy: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    redis = app.get<Redis>(REDIS);
    await waitForRedis(redis);

    const passwordHash = await app.get(PasswordService).hash(password);
    ({ id } = await fixture.create({ username, email, passwordHash }));
    await fixture.create({ username: inactive, passwordHash, isActive: false });
    const other = await fixture.create({
      username: forced,
      passwordHash,
      mustChangePassword: true,
    });
    userIds.push(id, other.id);
  });

  afterAll(async () => {
    for (const userId of userIds) {
      const sid = await redis.get(`auth:user-session:${userId}`);
      await redis.del(`auth:user-session:${userId}`, `auth:session:${sid}`);
    }
    await deleteKeys(redis, `auth:login:*:${net}.*`);
    await deleteKeys(redis, `global:ip:${net}.*`);
    await fixture.cleanup();
    await app.close();
  });

  it.each([
    ['e-mail', email.toUpperCase()],
    ['username', username.toLowerCase()],
  ])('200 por %s em qualquer caixa', async (_case, identifier) => {
    const res = await login(identifier, password);

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toStrictEqual({
      id,
      username,
      mustChangePassword: false,
    });
    expect(body.tokenType).toBe('Bearer');

    // Valida o JWT só com a chave pública publicada pelo próprio app.
    const jwks = (
      await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
    ).json();
    const { payload } = await jwtVerify(
      body.accessToken,
      createLocalJWKSet(jwks),
    );
    expect(payload.sub).toBe(id);
    expect(decodeJwt(body.accessToken)).not.toHaveProperty(
      'mustChangePassword',
    );
  });

  it.each([
    ['senha errada', username, 'senha-errada'],
    ['usuário inativo', inactive, password],
  ])('401: %s', async (_case, identifier, secret) => {
    const res = await login(identifier, secret);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toStrictEqual({ message: 'Credenciais inválidas' });
    expect(res.body).not.toContain('accessToken');
  });

  it('mustChangePassword vai na resposta e não no token', async () => {
    const res = await login(forced, password);

    expect(res.statusCode).toBe(200);
    expect(res.json().user.mustChangePassword).toBe(true);
    expect(decodeJwt(res.json().accessToken)).not.toHaveProperty(
      'mustChangePassword',
    );
  });

  const post = (url: '/auth/refresh' | '/auth/logout', cookie: string) =>
    app.inject({
      method: 'POST',
      url,
      headers: { cookie },
      remoteAddress: `${net}.3`,
    });

  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    (res.headers['set-cookie'] as string).split(';')[0];

  /** Chaves e valores de todas as sessões no Redis. */
  const dumpSessions = async () => {
    const sid = await redis.get(`auth:user-session:${id}`);
    const session = await redis.hgetall(`auth:session:${sid}`);
    return JSON.stringify([await redis.keys('auth:*'), sid, session]);
  };

  it('ciclo completo de sessão, sem token em texto puro no Redis', async () => {
    const issued: string[] = [];
    const expectNoPlainToken = async () => {
      const dump = await dumpSessions();
      for (const cookie of issued) {
        const [, family, secret] = cookie.split('=')[1].split('.');
        expect(dump).not.toContain(family);
        expect(dump).not.toContain(secret);
      }
    };
    const signIn = async () => {
      const res = await login(username, password, `${net}.3`);
      expect(res.statusCode).toBe(200);
      issued.push(cookieOf(res));
      return issued.at(-1)!;
    };

    const first = await signIn();
    await expectNoPlainToken();

    const renewed = await post('/auth/refresh', first);
    expect(renewed.statusCode).toBe(200);
    expect(renewed.json().user.id).toBe(id);
    issued.push(cookieOf(renewed));
    await expectNoPlainToken();

    await fixture.setActive(id, false);
    expect((await post('/auth/refresh', issued.at(-1)!)).statusCode).toBe(401);
    expect(await redis.get(`auth:user-session:${id}`)).toBeNull();
    await fixture.setActive(id, true);

    const second = await signIn();
    expect((await post('/auth/logout', second)).statusCode).toBe(204);
    expect((await post('/auth/refresh', second)).statusCode).toBe(401);
    expect(await redis.get(`auth:user-session:${id}`)).toBeNull();
  });

  it('429 após esgotar as tentativas da conta', async () => {
    const ip = `${net}.2`;
    // Lê o limite configurado, que pode vir do .env local.
    const max = app
      .get<ConfigService<Env, true>>(ConfigService)
      .get('RATE_LIMIT_STRICT_ACCOUNT_MAX', { infer: true });
    for (let i = 0; i < max; i++) {
      expect((await login(username, 'senha-errada', ip)).statusCode).toBe(401);
    }

    const res = await login(username, password, ip);

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
