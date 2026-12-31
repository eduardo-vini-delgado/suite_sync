import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { fastifyOptions } from '../src/config/fastify.options.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';
import { FakeSessionService } from './fake-session-service.js';

const rejecting = () => {
  const redis = fakeRedis();
  redis.eval.mockRejectedValue(new Error('fora do ar'));
  redis.del.mockRejectedValue(new Error('fora do ar'));
  return redis;
};

describe.each([
  ['comandos rejeitados', rejecting],
  // Cliente ioredis real apontando para uma porta fechada.
  ['porta fechada', undefined],
])('Fail-open: %s', (_case, redis) => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    setE2eEnv({ RATE_LIMIT_STRICT_IP_MAX: '1' });

    const { AppModule } = await import('../src/app.module.js');
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UsersRepository)
      .useValue({ findByUsername: vi.fn().mockResolvedValue(null) })
      .overrideProvider(BranchesRepository)
      .useValue({})
      // A sessão é fail-closed: aqui só interessa o rate limit.
      .overrideProvider(SessionService)
      .useValue(new FakeSessionService());
    if (redis) builder.overrideProvider(REDIS).useValue(redis());
    const moduleRef = await builder.compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(fastifyOptions()),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('o login segue respondendo além do limite', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { identifier: 'maria', password: 'x' },
      });
      expect(res.statusCode).toBe(401);
    }
  });
});
