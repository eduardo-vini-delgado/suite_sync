import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { fastifyOptions } from '../src/config/fastify.options.js';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';
import { FakeSessionService } from './fake-session-service.js';

const PASSWORD = 'senha-correta';
const BLOCKED = { message: 'Muitas tentativas. Tente novamente mais tarde.' };

describe('Rate limit (e2e, sem Redis)', () => {
  let app: NestFastifyApplication;
  const redis = fakeRedis();
  const repository = { findByEmail: vi.fn(), findByUsername: vi.fn() };
  let passwordHash: string;

  const login = (
    identifier: string,
    password = 'senha-errada',
    ip = '10.0.0.1',
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier, password },
      remoteAddress: ip,
      headers,
    });

  beforeAll(async () => {
    setE2eEnv({
      RATE_LIMIT_GLOBAL_MAX: '2',
      RATE_LIMIT_STRICT_IP_MAX: '6',
      RATE_LIMIT_STRICT_ACCOUNT_MAX: '3',
    });

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UsersRepository)
      .useValue(repository)
      .overrideProvider(BranchesRepository)
      .useValue({
        listActiveByUserId: async () => [{ id: 'branch-1', name: 'Matriz' }],
      })
      .overrideProvider(SessionService)
      .useValue(new FakeSessionService())
      .overrideProvider(REDIS)
      .useValue(redis)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(fastifyOptions()),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    passwordHash = await app.get(PasswordService).hash(PASSWORD);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    redis.counters.clear();
    redis.eval.mockClear();
    repository.findByUsername.mockReset().mockResolvedValue({
      id: 'id-1',
      username: 'MARIA',
      passwordHash,
      isActive: true,
      mustChangePassword: false,
    });
  });

  const exhaustAccount = async () => {
    for (let i = 0; i < 3; i++) {
      expect((await login('maria')).statusCode).toBe(401);
    }
  };

  it('429 por conta, com Retry-After e sem consultar o banco', async () => {
    await exhaustAccount();
    repository.findByUsername.mockClear();

    const res = await login('maria', PASSWORD);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toStrictEqual(BLOCKED);
    expect(res.headers['retry-after']).toBe('900');
    expect(repository.findByUsername).not.toHaveBeenCalled();
  });

  it('variar a caixa não contorna o limite', async () => {
    await exhaustAccount();

    expect((await login('  MaRiA ')).statusCode).toBe(429);
  });

  it('200 zera a chave por conta, mas não a de IP', async () => {
    await login('maria');
    await login('maria');

    expect((await login('maria', PASSWORD)).statusCode).toBe(200);

    expect([...redis.counters]).toStrictEqual([['auth:login:ip:10.0.0.1', 3]]);
  });

  it('limite por IP vale mesmo alternando o identificador', async () => {
    for (let i = 0; i < 6; i++) {
      expect((await login(`user${i}`)).statusCode).toBe(401);
    }

    const res = await login('outro');

    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
    // 6 contas + 1 IP: o bloqueio por IP não cria chave nova.
    expect(redis.counters.size).toBe(7);
  });

  it('outro IP continua entrando', async () => {
    await exhaustAccount();

    const res = await login('maria', PASSWORD, '10.0.0.2');

    expect(res.statusCode).toBe(200);
  });

  it('X-Forwarded-For forjado não muda o IP contado', async () => {
    for (let i = 0; i < 3; i++) {
      await login('maria', 'senha-errada', '10.0.0.1', {
        'x-forwarded-for': `203.0.113.${i}`,
      });
    }

    const res = await login('maria', 'senha-errada', '10.0.0.1', {
      'x-forwarded-for': '203.0.113.99',
    });

    expect(res.statusCode).toBe(429);
  });

  it('/health é isento e não toca no Redis', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
    }
    expect(redis.eval).not.toHaveBeenCalled();
  });
});
