import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  branches,
  userBranches,
} from '../src/modules/branches/branches.schema.js';
import type { Database } from '../src/shared/database/database.module.js';

/**
 * Cria filiais e vínculos descartáveis e remove somente os que criou.
 * O `cleanup` vem antes do de usuários, por causa das FKs.
 */
export function branchesFixture(db: () => Database) {
  const ids: string[] = [];
  const actor = randomUUID();

  return {
    async create(name: string, isActive = true) {
      const [branch] = await db()
        .insert(branches)
        .values({
          id: randomUUID(),
          name,
          isActive,
          createdAt: new Date(),
          createdBy: actor,
          updatedAt: new Date(),
          updatedBy: actor,
        })
        .returning();
      ids.push(branch.id);
      return branch;
    },

    async link(userId: string, branchId: string, isActive = true) {
      await db().insert(userBranches).values({
        userId,
        branchId,
        isActive,
        createdBy: actor,
        updatedBy: actor,
      });
    },

    async setActive(id: string, isActive: boolean) {
      await db().update(branches).set({ isActive }).where(eq(branches.id, id));
    },

    async setLinkActive(userId: string, branchId: string, isActive: boolean) {
      await db()
        .update(userBranches)
        .set({ isActive })
        .where(
          and(
            eq(userBranches.userId, userId),
            eq(userBranches.branchId, branchId),
          ),
        );
    },

    async cleanup() {
      if (ids.length === 0) return;
      await db()
        .delete(userBranches)
        .where(inArray(userBranches.branchId, ids));
      await db().delete(branches).where(inArray(branches.id, ids));
    },
  };
}
