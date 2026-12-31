import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createLocalJWKSet, decodeJwt, jwtVerify } from 'jose';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { TokenService } from '../src/modules/auth/services/token.service.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';
import { FakeSessionService } from './fake-session-service.js';

const PASSWORD = 'senha-correta';
const MATRIZ = { id: '6f9b2c1e-8a3d-4f6b-9c2a-1d4e5f6a7b8c', name: 'Matriz' };
const ALHEIA = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const SET_COOKIE =
  /^suite_sync_rt=([\w.-]+); Max-Age=604800; Path=\/auth; HttpOnly; Secure; SameSite=Strict$/;
const UNAUTHORIZED = {
  message: 'Autenticação expirada ou inválida. Faça login novamente.',
};

describe('POST /auth/select-branch (e2e, sem banco)', () => {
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
  let user: Record<string, unknown>;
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

  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    sessions.clear();
    user = {
      id: 'id-1',
      username: 'MARIA',
      passwordHash,
      isActive: true,
      mustChangePassword: false,
    };
    repository.findByUsername.mockReset().mockResolvedValue(user);
    repository.findById.mockReset().mockResolvedValue(user);
    branches.listActiveByUserId.mockReset().mockResolvedValue([MATRIZ]);
    branches.findActiveByUserAndBranch
      .mockReset()
      .mockImplementation(async (_userId: string, id: string) =>
        id === MATRIZ.id ? MATRIZ : null,
      );
  });

  const preAuth = async (): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier: 'maria', password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res.json().preAuthToken;
  };

  const select = (
    authorization: string | undefined,
    payload: object = { branchId: MATRIZ.id },
  ) =>
    app.inject({
      method: 'POST',
      url: '/auth/select-branch',
      headers: authorization === undefined ? {} : { authorization },
      payload,
    });

  const expectUnauthorized = async (authorization: string | undefined) => {
    const res = await select(authorization);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toStrictEqual(UNAUTHORIZED);
    expect(res.headers['set-cookie']).toBeUndefined();
  };

  it('fluxo completo: access token com sid e branchId, e o cookie', async () => {
    const res = await select(`Bearer ${await preAuth()}`);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
    expect(res.json()).toStrictEqual({
      message: 'Login realizado com sucesso',
      accessToken: expect.any(String),
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'id-1', username: 'MARIA', mustChangePassword: false },
      branch: MATRIZ,
    });

    const cookie = res.headers['set-cookie'] as string;
    expect(cookie).toMatch(SET_COOKIE);
    const token = SET_COOKIE.exec(cookie)![1];
    for (const part of token.split('.').slice(1)) {
      expect(res.body).not.toContain(part);
    }

    const jwks = (
      await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
    ).json();
    const { payload } = await jwtVerify(
      res.json().accessToken,
      createLocalJWKSet(jwks),
      { issuer: 'suite-sync-iam', audience: 'suite-sync-api', typ: 'at+jwt' },
    );
    expect(payload).toMatchObject({
      sub: 'id-1',
      username: 'MARIA',
      sid: token.split('.')[0],
      branchId: MATRIZ.id,
    });
    expect(payload).not.toHaveProperty('mustChangePassword');
  });

  it('401 sem header, com outro esquema ou com token inválido', async () => {
    const token = await preAuth();

    for (const value of [undefined, token, `Basic ${token}`, 'Bearer lixo']) {
      await expectUnauthorized(value);
    }
  });

  it('401: access token no lugar do pre-auth', async () => {
    const { accessToken } = (await select(`Bearer ${await preAuth()}`)).json();

    expect(decodeJwt(accessToken).sub).toBe('id-1');
    await expectUnauthorized(`Bearer ${accessToken}`);
  });

  it('401: pre-auth expirado', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 301_000 });
    const { preAuthToken } = await app
      .get(TokenService)
      .issuePreAuthToken('id-1');
    vi.useRealTimers();

    await expectUnauthorized(`Bearer ${preAuthToken}`);
  });

  it('401 no segundo uso do mesmo token', async () => {
    const header = `Bearer ${await preAuth()}`;
    expect((await select(header)).statusCode).toBe(200);

    await expectUnauthorized(header);
  });

  it('401: usuário desativado entre as etapas', async () => {
    const header = `Bearer ${await preAuth()}`;
    repository.findById.mockResolvedValue({ ...user, isActive: false });

    await expectUnauthorized(header);
  });

  it('403 não consome o token: outra filial pode ser escolhida', async () => {
    const header = `Bearer ${await preAuth()}`;

    const res = await select(header, { branchId: ALHEIA });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toStrictEqual({
      message: 'Acesso à filial não permitido',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await select(header)).statusCode).toBe(200);
  });

  it.each([
    ['sem branchId', {}],
    ['não UUID', { branchId: 'matriz' }],
    ['tipo errado', { branchId: 1 }],
  ])('400: %s', async (_case, payload) => {
    const res = await select(`Bearer ${await preAuth()}`, payload);

    expect(res.statusCode).toBe(400);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(branches.findActiveByUserAndBranch).not.toHaveBeenCalled();
  });
});
