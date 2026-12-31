import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { fastifyOptions } from '../src/config/fastify.options.js';
import {
  formatRefreshToken,
  generateRefreshToken,
} from '../src/modules/auth/helpers/refresh-token.js';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { TokenService } from '../src/modules/auth/services/token.service.js';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';

const PASSWORD = 'senha-correta';
const UNAVAILABLE = {
  message: 'Serviço temporariamente indisponível. Tente novamente.',
};

const rejecting = () => {
  const failure = () => Promise.reject(new Error('fora do ar'));
  return {
    ...fakeRedis(),
    eval: vi.fn(failure),
    del: vi.fn(failure),
    set: vi.fn(failure),
    hmget: vi.fn(failure),
  };
};

describe.each([
  ['comandos rejeitados', rejecting],
  // Cliente ioredis real apontando para uma porta fechada.
  ['porta fechada', undefined],
])('Sessão fail-closed: %s', (_case, redis) => {
  let app: NestFastifyApplication;
  const repository = {
    findByEmail: vi.fn(),
    findByUsername: vi.fn(),
    findById: vi.fn(),
  };
  const branches = {
    listActiveByUserId: vi.fn(),
    findActiveByUserAndBranch: vi.fn(),
  };
  const cookie = `suite_sync_rt=${formatRefreshToken(generateRefreshToken())}`;

  beforeAll(async () => {
    setE2eEnv();

    const { AppModule } = await import('../src/app.module.js');
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UsersRepository)
      .useValue(repository)
      .overrideProvider(BranchesRepository)
      .useValue(branches);
    if (redis) builder.overrideProvider(REDIS).useValue(redis());
    const moduleRef = await builder.compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(fastifyOptions()),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    repository.findByUsername.mockResolvedValue({
      id: 'id-1',
      username: 'MARIA',
      passwordHash: await app.get(PasswordService).hash(PASSWORD),
      isActive: true,
      mustChangePassword: false,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([PASSWORD, 'senha-errada'])(
    'login com %s: 503, sem token e sem consultar o banco',
    async (password) => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { identifier: 'maria', password },
      });

      expect(res.statusCode).toBe(503);
      expect(res.json()).toStrictEqual(UNAVAILABLE);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(repository.findByUsername).not.toHaveBeenCalled();
    },
  );

  it('select-branch com pre-auth válido: 503 sem consultar o banco', async () => {
    const { preAuthToken } = await app
      .get(TokenService)
      .issuePreAuthToken('id-1');

    const res = await app.inject({
      method: 'POST',
      url: '/auth/select-branch',
      headers: { authorization: `Bearer ${preAuthToken}` },
      payload: { branchId: '6f9b2c1e-8a3d-4f6b-9c2a-1d4e5f6a7b8c' },
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toStrictEqual(UNAVAILABLE);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(repository.findById).not.toHaveBeenCalled();
    expect(branches.findActiveByUserAndBranch).not.toHaveBeenCalled();
  });

  it.each(['/auth/refresh', '/auth/logout'])(
    '%s com cookie válido: 503 sem limpar o cookie',
    async (url) => {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { cookie },
      });

      expect(res.statusCode).toBe(503);
      expect(res.json()).toStrictEqual(UNAVAILABLE);
      expect(res.headers['set-cookie']).toBeUndefined();
    },
  );

  it('logout sem cookie: 204', async () => {
    const res = await app.inject({ method: 'POST', url: '/auth/logout' });

    expect(res.statusCode).toBe(204);
  });
});
