import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { type NewUser, users } from '../src/modules/users/users.schema.js';
import type { Database } from '../src/shared/database/database.module.js';

/** Cria usuários descartáveis e remove somente os que criou. */
export function usersFixture(db: () => Database) {
  const ids: string[] = [];

  return {
    async create(values: Pick<NewUser, 'username'> & Partial<NewUser>) {
      const actor = randomUUID();
      const [user] = await db()
        .insert(users)
        .values({
          passwordHash: 'sem-hash',
          createdBy: actor,
          updatedBy: actor,
          ...values,
        })
        .returning();
      ids.push(user.id);
      return user;
    },

    async setActive(id: string, isActive: boolean) {
      await db().update(users).set({ isActive }).where(eq(users.id, id));
    },

    async cleanup() {
      if (ids.length > 0) {
        await db().delete(users).where(inArray(users.id, ids));
      }
    },
  };
}
