import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';

describe('GET /.well-known/jwks.json (e2e, sem banco)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    setE2eEnv();
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(REDIS)
      .useValue(fakeRedis())
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ logger: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const get = () => app.inject({ method: 'GET', url: '/.well-known/jwks.json' });

  it('200 público, em JSON, com cache', async () => {
    const res = await get();

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['cache-control']).toContain('public');
    expect(res.headers['cache-control']).toContain('max-age=300');
  });

  it('publica uma chave Ed25519 sem segredo', async () => {
    const res = await get();
    const { keys } = res.json();

    expect(keys).toHaveLength(1);
    expect(Object.keys(keys[0]).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x']);
    expect(keys[0]).toMatchObject({
      kty: 'OKP',
      crv: 'Ed25519',
      kid: 'test-key',
      alg: 'EdDSA',
      use: 'sig',
    });
    expect(keys[0]).not.toHaveProperty('d');

    const privateKey = process.env.JWT_PRIVATE_KEY!;
    expect(res.body).not.toContain(privateKey);
    expect(res.body).not.toContain(Buffer.from(privateKey, 'base64').toString());
  });
});

describe('boot sem JWT_PRIVATE_KEY válida', () => {
  it.each(['', 'lixo'])('falha com %j', async (value) => {
    vi.resetModules();
    setE2eEnv({ JWT_PRIVATE_KEY: value });
    const boot = async () => {
      const { AppModule } = await import('../src/app.module.js');
      await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(REDIS)
        .useValue(fakeRedis())
        .compile();
    };

    await expect(boot()).rejects.toThrow('Invalid environment variables');
  });
});
