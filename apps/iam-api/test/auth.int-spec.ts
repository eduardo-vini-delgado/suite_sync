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
import { branchesFixture } from './branches-fixture.js';
import { deleteKeys, waitForRedis } from './redis-helpers.js';
import { usersFixture } from './users-fixture.js';

describe('Login com seleção de filial (PostgreSQL e Redis)', () => {
  const suffix = randomBytes(6).toString('hex');
  const username = `INT_AUTH_${suffix.toUpperCase()}`;
  const email = `int.auth.${suffix}@example.com`;
  const inactive = `INT_OFF_${suffix.toUpperCase()}`;
  const forced = `INT_MCP_${suffix.toUpperCase()}`;
  const unlinked = `INT_NOB_${suffix.toUpperCase()}`;
  const password = randomBytes(16).toString('hex');

  // IPs próprios por execução, para não herdar contadores de execuções anteriores.
  const net = `10.${randomInt(256)}.${randomInt(256)}`;

  let app: NestFastifyApplication;
  let redis: Redis;
  let id: string;
  let branch: { id: string; name: string };
  const userIds: string[] = [];
  const fixture = usersFixture(() => app.get<Database>(DRIZZLE));
  const branches = branchesFixture(() => app.get<Database>(DRIZZLE));
  const preAuthIds: string[] = [];

  const login = (identifier: string, secret: string, ip = `${net}.1`) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier, password: secret },
      remoteAddress: ip,
    });

  const selectBranch = (preAuthToken: string, ip = `${net}.1`) => {
    preAuthIds.push(decodeJwt(preAuthToken).jti!);
    return app.inject({
      method: 'POST',
      url: '/auth/select-branch',
      headers: { authorization: `Bearer ${preAuthToken}` },
      payload: { branchId: branch.id },
      remoteAddress: ip,
    });
  };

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
    await fixture.create({ username: unlinked, passwordHash });
    userIds.push(id, other.id);

    const created = await branches.create(`Matriz ${suffix}`);
    branch = { id: created.id, name: created.name };
    await branches.link(id, branch.id);
    await branches.link(other.id, branch.id);
  });

  afterAll(async () => {
    for (const userId of userIds) {
      const sid = await redis.get(`auth:user-session:${userId}`);
      await redis.del(`auth:user-session:${userId}`, `auth:session:${sid}`);
    }
    for (const jti of preAuthIds) await redis.del(`auth:pre-auth:${jti}`);
    await deleteKeys(redis, `auth:login:*:${net}.*`);
    await deleteKeys(redis, `global:ip:${net}.*`);
    await branches.cleanup();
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
    expect(body.branches).toStrictEqual([branch]);
    expect(res.headers['set-cookie']).toBeUndefined();

    const selected = await selectBranch(body.preAuthToken);
    expect(selected.statusCode).toBe(200);
    expect(selected.json().branch).toStrictEqual(branch);
    const { accessToken } = selected.json();

    // Valida o JWT só com a chave pública publicada pelo próprio app.
    const jwks = (
      await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
    ).json();
    const { payload } = await jwtVerify(accessToken, createLocalJWKSet(jwks));
    expect(payload).toMatchObject({ sub: id, branchId: branch.id });
    expect(payload).not.toHaveProperty('mustChangePassword');
  });

  it('403 sem filial ativa', async () => {
    const res = await login(unlinked, password);

    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('preAuthToken');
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
    expect(decodeJwt(res.json().preAuthToken)).not.toHaveProperty(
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
      const validated = await login(username, password, `${net}.3`);
      expect(validated.statusCode).toBe(200);
      const res = await selectBranch(validated.json().preAuthToken, `${net}.3`);
      expect(res.statusCode).toBe(200);
      issued.push(cookieOf(res));
      return issued.at(-1)!;
    };

    const first = await signIn();
    await expectNoPlainToken();

    const renewed = await post('/auth/refresh', first);
    expect(renewed.statusCode).toBe(200);
    expect(renewed.json().user.id).toBe(id);
    expect(renewed.json().branch).toStrictEqual(branch);
    expect(decodeJwt(renewed.json().accessToken).branchId).toBe(branch.id);
    issued.push(cookieOf(renewed));
    await expectNoPlainToken();

    await fixture.setActive(id, false);
    expect((await post('/auth/refresh', issued.at(-1)!)).statusCode).toBe(401);
    expect(await redis.get(`auth:user-session:${id}`)).toBeNull();
    await fixture.setActive(id, true);

    // Perder o vínculo ou a filial encerra a sessão no refresh seguinte.
    for (const setAccess of [
      (active: boolean) => branches.setLinkActive(id, branch.id, active),
      (active: boolean) => branches.setActive(branch.id, active),
    ]) {
      const cookie = await signIn();
      const sid = cookie.split('=')[1].split('.')[0];
      await setAccess(false);

      const rejected = await post('/auth/refresh', cookie);

      expect(rejected.statusCode).toBe(401);
      expect(rejected.headers['set-cookie']).toContain('Max-Age=0');
      expect(await redis.exists(`auth:session:${sid}`)).toBe(0);
      expect(await redis.get(`auth:user-session:${id}`)).toBeNull();
      await setAccess(true);
    }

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
