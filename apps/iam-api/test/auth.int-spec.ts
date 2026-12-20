import { randomBytes } from 'node:crypto';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import {
  type Database,
  DRIZZLE,
} from '../src/shared/database/database.module.js';
import { usersFixture } from './users-fixture.js';

describe('POST /auth/login (PostgreSQL)', () => {
  const suffix = randomBytes(6).toString('hex');
  const username = `INT_AUTH_${suffix.toUpperCase()}`;
  const email = `int.auth.${suffix}@example.com`;
  const inactive = `INT_OFF_${suffix.toUpperCase()}`;
  const password = randomBytes(16).toString('hex');

  let app: NestFastifyApplication;
  let id: string;
  const fixture = usersFixture(() => app.get<Database>(DRIZZLE));

  const login = (identifier: string, secret: string) =>
    app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { identifier, password: secret },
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

    const passwordHash = await app.get(PasswordService).hash(password);
    ({ id } = await fixture.create({ username, email, passwordHash }));
    await fixture.create({ username: inactive, passwordHash, isActive: false });
  });

  afterAll(async () => {
    await fixture.cleanup();
    await app.close();
  });

  it.each([
    ['e-mail', email.toUpperCase()],
    ['username', username.toLowerCase()],
  ])('200 por %s em qualquer caixa', async (_case, identifier) => {
    const res = await login(identifier, password);

    expect(res.statusCode).toBe(200);
    expect(res.json().user).toStrictEqual({
      id,
      username,
      mustChangePassword: false,
    });
  });

  it.each([
    ['senha errada', username, 'senha-errada'],
    ['usuário inativo', inactive, password],
  ])('401: %s', async (_case, identifier, secret) => {
    const res = await login(identifier, secret);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toStrictEqual({ message: 'Credenciais inválidas' });
  });
});
