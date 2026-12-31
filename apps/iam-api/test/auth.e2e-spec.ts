import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createLocalJWKSet, decodeJwt, jwtVerify } from 'jose';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';
import { FakeSessionService } from './fake-session-service.js';

const PASSWORD = 'senha-correta';
const MATRIZ = {
  id: '6f9b2c1e-8a3d-4f6b-9c2a-1d4e5f6a7b8c',
  name: 'Matriz',
};
const PRAIA = {
  id: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
  name: 'Praia',
};
const success = (branches: object[]) => ({
  message: 'Selecione a filial para continuar',
  preAuthToken: expect.any(String),
  tokenType: 'Bearer',
  expiresIn: 300,
  user: { id: 'id-1', username: 'MARIA', mustChangePassword: false },
  branches,
});

describe('POST /auth/login (e2e, sem banco)', () => {
  let app: NestFastifyApplication;
  const repository = {
    findByEmail: vi.fn(),
    findByUsername: vi.fn(),
  };
  const branches = { listActiveByUserId: vi.fn() };
  let passwordHash: string;

  const user = (isActive = true) => ({
    id: 'id-1',
    username: 'MARIA',
    passwordHash,
    isActive,
    mustChangePassword: false,
  });

  const login = (payload: object | string) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload,
    });

  beforeAll(async () => {
    setE2eEnv();

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UsersRepository)
      .useValue(repository)
      .overrideProvider(BranchesRepository)
      .useValue(branches)
      .overrideProvider(SessionService)
      .useValue(new FakeSessionService())
      .overrideProvider(REDIS)
      .useValue(fakeRedis())
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ logger: false, trustProxy: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    passwordHash = await app.get(PasswordService).hash(PASSWORD);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    repository.findByEmail.mockResolvedValue(null);
    repository.findByUsername.mockResolvedValue(null);
    branches.listActiveByUserId.mockResolvedValue([MATRIZ]);
  });

  it.each([
    ['uma filial', [MATRIZ]],
    ['duas filiais', [MATRIZ, PRAIA]],
  ])('200 por username, com %s e sem sessão', async (_case, found) => {
    repository.findByUsername.mockResolvedValue(user());
    branches.listActiveByUserId.mockResolvedValue(found);

    const res = await login({ identifier: ' maria ', password: PASSWORD });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toStrictEqual(success(found));
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body).not.toContain('accessToken');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
    expect(repository.findByUsername).toHaveBeenCalledWith('MARIA');
  });

  it('200 por e-mail', async () => {
    repository.findByEmail.mockResolvedValue(user());

    const res = await login({
      identifier: 'Maria@Hotel.com',
      password: PASSWORD,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toStrictEqual(success([MATRIZ]));
    expect(repository.findByEmail).toHaveBeenCalledWith('maria@hotel.com');
  });

  it('403 sem filial ativa, sem token', async () => {
    repository.findByUsername.mockResolvedValue(user());
    branches.listActiveByUserId.mockResolvedValue([]);

    const res = await login({ identifier: 'maria', password: PASSWORD });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toStrictEqual({
      message: 'Usuário sem filial ativa. Procure o administrador.',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('o pre-auth tem aud próprio e é recusado como access token', async () => {
    repository.findByUsername.mockResolvedValue(user());

    const { preAuthToken, user: body } = (
      await login({ identifier: 'maria', password: PASSWORD })
    ).json();
    const jwks = (
      await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
    ).json();

    const keys = createLocalJWKSet(jwks);
    await expect(
      jwtVerify(preAuthToken, keys, { audience: 'suite-sync-api' }),
    ).rejects.toMatchObject({ claim: 'aud' });
    await expect(
      jwtVerify(preAuthToken, keys, { audience: 'suite-sync-api:pre-auth' }),
    ).resolves.toMatchObject({ payload: { sub: body.id } });
    expect(decodeJwt(preAuthToken)).not.toHaveProperty('branchId');
  });

  it.each([
    ['usuário inexistente', () => null, PASSWORD],
    ['usuário inativo', () => user(false), PASSWORD],
    ['senha errada', () => user(), 'senha-errada'],
  ])('401: %s', async (_case, found, password) => {
    repository.findByUsername.mockResolvedValue(found());

    const res = await login({ identifier: 'maria', password });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toStrictEqual({ message: 'Credenciais inválidas' });
    expect(res.body).not.toContain('accessToken');
  });

  it.each([
    ['corpo vazio', {}],
    ['sem identifier', { password: PASSWORD }],
    ['sem senha', { identifier: 'maria' }],
    ['tipos errados', { identifier: 1, password: true }],
  ])('400: %s', async (_case, payload) => {
    const res = await login(payload);

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      message: 'Dados de entrada inválidos',
      errors: expect.any(Array),
    });
    expect(repository.findByEmail).not.toHaveBeenCalled();
    expect(repository.findByUsername).not.toHaveBeenCalled();
  });

  it('400: JSON malformado', async () => {
    const res = await login('{"identifier":');

    expect(res.statusCode).toBe(400);
    expect(repository.findByUsername).not.toHaveBeenCalled();
  });
});
