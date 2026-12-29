import { randomBytes, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { UsersRepository } from '../src/modules/users/users.repository.js';
import {
  type Database,
  schema,
} from '../src/shared/database/database.module.js';
import { usersFixture } from './users-fixture.js';

describe('UsersRepository (PostgreSQL)', () => {
  const suffix = randomBytes(6).toString('hex');
  // Gravados em caixa mista de propósito: a busca não depende do que está salvo.
  const username = `Int_Repo_${suffix}`;
  const email = `Int.Repo.${suffix}@Example.com`;

  let pool: Pool;
  let db: Database;
  let repository: UsersRepository;
  let id: string;
  const fixture = usersFixture(() => db);

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    db = drizzle(pool, { schema });
    repository = new UsersRepository(db);
    ({ id } = await fixture.create({ username, email, isActive: false }));
  });

  afterAll(async () => {
    await fixture.cleanup();
    await pool.end();
  });

  it('encontra por e-mail em lowercase, inclusive inativo', async () => {
    await expect(
      repository.findByEmail(email.toLowerCase()),
    ).resolves.toMatchObject({ id, username, isActive: false });
  });

  it('encontra por username em UPPERCASE', async () => {
    await expect(
      repository.findByUsername(username.toUpperCase()),
    ).resolves.toMatchObject({ id });
  });

  it('encontra por id', async () => {
    await expect(repository.findById(id)).resolves.toMatchObject({
      id,
      username,
    });
    await expect(repository.findById(randomUUID())).resolves.toBeNull();
  });

  it('retorna null quando não existe', async () => {
    await expect(
      repository.findByEmail(`nao.${suffix}@example.com`),
    ).resolves.toBeNull();
    await expect(
      repository.findByUsername(`NAO_${suffix.toUpperCase()}`),
    ).resolves.toBeNull();
  });

  it('trata "_" e "%" como texto literal', async () => {
    await expect(
      repository.findByUsername(`INT%${suffix.toUpperCase()}`),
    ).resolves.toBeNull();
    // Se "_" fosse curinga, casaria com os "." do e-mail.
    await expect(
      repository.findByEmail(`int_repo_${suffix}@example.com`),
    ).resolves.toBeNull();
  });

  it('rejeita username que difere só na caixa', async () => {
    await expect(
      fixture.create({ username: username.toLowerCase() }),
    ).rejects.toMatchObject({
      cause: { constraint: 'users_username_upper_uidx' },
    });
  });
});
