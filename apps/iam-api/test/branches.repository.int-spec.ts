import { randomBytes, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { BranchesRepository } from '../src/modules/branches/branches.repository.js';
import {
  type Database,
  schema,
} from '../src/shared/database/database.module.js';
import { branchesFixture } from './branches-fixture.js';
import { usersFixture } from './users-fixture.js';

describe('BranchesRepository (PostgreSQL)', () => {
  const suffix = randomBytes(6).toString('hex').toUpperCase();

  let pool: Pool;
  let db: Database;
  let repository: BranchesRepository;
  let userId: string;
  let otherId: string;
  const users = usersFixture(() => db);
  const fixture = branchesFixture(() => db);

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    db = drizzle(pool, { schema });
    repository = new BranchesRepository(db);
    ({ id: userId } = await users.create({ username: `INT_BR_${suffix}` }));
    ({ id: otherId } = await users.create({ username: `INT_BR2_${suffix}` }));
  });

  afterAll(async () => {
    await fixture.cleanup();
    await users.cleanup();
    await pool.end();
  });

  const linked = async (
    name: string,
    { branch = true, link = true, user = userId } = {},
  ) => {
    const { id } = await fixture.create(name, branch);
    await fixture.link(user, id, link);
    return { id, name };
  };

  it('lista só o que está ativo, por nome e sem vazar outro usuário', async () => {
    // Criadas fora de ordem de propósito.
    const b = await linked(`B ${suffix}`);
    const a = await linked(`A ${suffix}`);
    const others = await linked(`C ${suffix}`, { user: otherId });
    await linked(`D ${suffix}`, { branch: false });
    await linked(`E ${suffix}`, { link: false });

    await expect(repository.listActiveByUserId(userId)).resolves.toStrictEqual([
      a,
      b,
    ]);
    await expect(repository.listActiveByUserId(otherId)).resolves.toStrictEqual(
      [others],
    );
    await expect(
      repository.findActiveByUserAndBranch(userId, others.id),
    ).resolves.toBeNull();
  });

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ])(
    'filial ativa=%s, vínculo ativo=%s: acesso=%s',
    async (branch, link, allowed) => {
      const created = await linked(`X ${suffix}`, { branch, link });

      await expect(
        repository.findActiveByUserAndBranch(userId, created.id),
      ).resolves.toStrictEqual(allowed ? created : null);
    },
  );

  it('filial inexistente: null', async () => {
    await expect(
      repository.findActiveByUserAndBranch(userId, randomUUID()),
    ).resolves.toBeNull();
  });
});
