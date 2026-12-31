import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { decodeJwt } from 'jose';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';
import { FakeSessionService } from './fake-session-service.js';

const PASSWORD = 'senha-correta';
const ATTRIBUTES = 'Path=/auth; HttpOnly; Secure; SameSite=Strict';
const SET_COOKIE = new RegExp(
  `^suite_sync_rt=([\\w.-]+); Max-Age=604800; ${ATTRIBUTES}$`,
);
const CLEARED = `suite_sync_rt=; Max-Age=0; ${ATTRIBUTES}`;
const INVALID = { message: 'Sessão inválida ou expirada' };
const MATRIZ = { id: '6f9b2c1e-8a3d-4f6b-9c2a-1d4e5f6a7b8c', name: 'Matriz' };

describe('Sessão: login, refresh e logout (e2e, sem banco)', () => {
  let app: NestFastifyApplication;
  const sessions = new FakeSessionService();
  const repository = {
    findByEmail: vi.fn(),
    findByUsername: vi.fn(),
    findById: vi.fn(),
  };
  const branches = {
    listActiveByUserId: vi.fn(),
    findActiveByUserAndBranch: vi.fn(),
  };
  let passwordHash: string;

  beforeAll(async () => {
    setE2eEnv();

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UsersRepository)
      .useValue(repository)
      .overrideProvider(BranchesRepository)
      .useValue(branches)
      .overrideProvider(SessionService)
      .useValue(sessions)
      .overrideProvider(REDIS)
      .useValue(fakeRedis())
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ logger: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    passwordHash = await app.get(PasswordService).hash(PASSWORD);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    sessions.clear();
    const user = {
      id: 'id-1',
      username: 'MARIA',
      passwordHash,
      isActive: true,
      mustChangePassword: false,
    };
    repository.findByUsername.mockReset().mockResolvedValue(user);
    repository.findById.mockReset().mockResolvedValue(user);
    branches.listActiveByUserId.mockReset().mockResolvedValue([MATRIZ]);
    branches.findActiveByUserAndBranch.mockReset().mockResolvedValue(MATRIZ);
  });

  const cookieOf = (res: { headers: Record<string, unknown> }) => {
    const header = res.headers['set-cookie'] as string;
    expect(header).toMatch(SET_COOKIE);
    return header.split(';')[0];
  };

  const validatePassword = async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier: 'maria', password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res;
  };

  /** As duas etapas: senha e filial. */
  const login = async () => {
    const { preAuthToken } = (await validatePassword()).json();
    const res = await app.inject({
      method: 'POST',
      url: '/auth/select-branch',
      headers: { authorization: `Bearer ${preAuthToken}` },
      payload: { branchId: MATRIZ.id },
    });
    expect(res.statusCode).toBe(200);
    return res;
  };

  const post = (
    url: '/auth/refresh' | '/auth/logout',
    cookie?: string,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url,
      headers: cookie === undefined ? headers : { ...headers, cookie },
    });

  const refresh = (cookie?: string) => post('/auth/refresh', cookie);
  const logout = (cookie?: string) => post('/auth/logout', cookie);

  const expectRejected = async (cookie?: string) => {
    const res = await refresh(cookie);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toStrictEqual(INVALID);
    expect(res.headers['set-cookie']).toBe(CLEARED);
  };

  it('login envia o cookie e o corpo não contém o refresh token', async () => {
    const res = await login();
    const token = cookieOf(res).split('=')[1];

    expect(Object.keys(res.json()).sort()).toEqual([
      'accessToken',
      'branch',
      'expiresIn',
      'message',
      'tokenType',
      'user',
    ]);
    for (const part of token.split('.').slice(1)) {
      expect(res.body).not.toContain(part);
    }
    expect(decodeJwt(res.json().accessToken).sid).toBe(token.split('.')[0]);
  });

  it('refresh troca o cookie e mantém o sid e o branchId', async () => {
    const first = await login();
    const cookie = cookieOf(first);

    const res = await refresh(`outro=1; ${cookie}`);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
    expect(res.json()).toStrictEqual({
      accessToken: expect.any(String),
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'id-1', username: 'MARIA', mustChangePassword: false },
      branch: MATRIZ,
    });
    expect(cookieOf(res)).not.toBe(cookie);
    expect(decodeJwt(res.json().accessToken).branchId).toBe(MATRIZ.id);
    expect(decodeJwt(res.json().accessToken).sid).toBe(
      decodeJwt(first.json().accessToken).sid,
    );
  });

  it('token anterior dentro da janela: 200 sem Set-Cookie', async () => {
    const old = cookieOf(await login());
    await refresh(old);

    const res = await refresh(old);

    expect(res.statusCode).toBe(200);
    expect(res.json().accessToken).toEqual(expect.any(String));
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('reuso fora da janela: 401 e o token atual também cai', async () => {
    const old = cookieOf(await login());
    const current = cookieOf(await refresh(old));
    sessions.expireGrace();

    await expectRejected(old);
    await expectRejected(current);
  });

  it('usuário desativado não renova', async () => {
    const cookie = cookieOf(await login());
    repository.findById.mockResolvedValue({ id: 'id-1', isActive: false });

    await expectRejected(cookie);
  });

  it('filial desativada: 401 com limpeza, e a sessão não volta', async () => {
    const cookie = cookieOf(await login());
    branches.findActiveByUserAndBranch.mockResolvedValue(null);

    await expectRejected(cookie);

    branches.findActiveByUserAndBranch.mockResolvedValue(MATRIZ);
    await expectRejected(cookie);
  });

  it('só validar a senha de novo não derruba a sessão atual', async () => {
    const cookie = cookieOf(await login());

    await validatePassword();

    expect((await refresh(cookie)).statusCode).toBe(200);
  });

  it('um segundo login invalida o refresh do primeiro', async () => {
    const first = cookieOf(await login());
    const second = cookieOf(await login());

    await expectRejected(first);
    expect((await refresh(second)).statusCode).toBe(200);
  });

  it('logout: 204 com limpeza, idempotente, e o refresh deixa de valer', async () => {
    const cookie = cookieOf(await login());

    for (const value of [cookie, cookie, undefined, 'suite_sync_rt=lixo']) {
      const res = await logout(value);
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      expect(res.headers['set-cookie']).toBe(CLEARED);
    }
    await expectRejected(cookie);
  });

  it.each([undefined, 'suite_sync_rt=lixo', 'x_suite_sync_rt=a', ';;='])(
    'refresh com cookie %j: 401',
    async (cookie) => {
      await expectRejected(cookie);
    },
  );

  // Alguns clientes enviam Content-Type em POST sem corpo.
  it.each([
    'application/json',
    'application/x-www-form-urlencoded',
    'text/plain',
  ])('POST sem corpo com Content-Type %s não dá 400', async (contentType) => {
    const headers = { 'content-type': contentType };
    const cookie = cookieOf(await login());

    const renewed = await post('/auth/refresh', cookie, headers);
    expect(renewed.statusCode).toBe(200);
    const res = await post('/auth/logout', cookieOf(renewed), headers);
    expect(res.statusCode).toBe(204);
  });
});
