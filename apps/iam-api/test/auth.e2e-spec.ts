import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PasswordService } from '../src/modules/auth/services/password.service.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { REDIS } from '../src/shared/redis/redis.module.js';
import { setE2eEnv } from './e2e-env.js';
import { fakeRedis } from './fake-redis.js';

const PASSWORD = 'senha-correta';
const SUCCESS = {
  message: 'Login realizado com sucesso',
  user: { id: 'id-1', username: 'MARIA', mustChangePassword: false },
};

describe('POST /auth/login (e2e, sem banco)', () => {
  let app: NestFastifyApplication;
  const repository = {
    findByEmail: vi.fn(),
    findByUsername: vi.fn(),
  };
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
  });

  it('200 por username', async () => {
    repository.findByUsername.mockResolvedValue(user());

    const res = await login({ identifier: ' maria ', password: PASSWORD });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toStrictEqual(SUCCESS);
    expect(repository.findByUsername).toHaveBeenCalledWith('MARIA');
  });

  it('200 por e-mail', async () => {
    repository.findByEmail.mockResolvedValue(user());

    const res = await login({
      identifier: 'Maria@Hotel.com',
      password: PASSWORD,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toStrictEqual(SUCCESS);
    expect(repository.findByEmail).toHaveBeenCalledWith('maria@hotel.com');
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
