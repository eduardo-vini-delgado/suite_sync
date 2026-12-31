import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import {
  type Database,
  DRIZZLE,
} from '../../shared/database/database.module.js';
import { branches, userBranches } from './branches.schema.js';

export interface BranchSummary {
  id: string;
  name: string;
}

const columns = { id: branches.id, name: branches.name };

const linkToBranch = eq(userBranches.branchId, branches.id);

// O acesso exige vínculo e filial ativos.
const accessibleBy = (userId: string) =>
  and(
    eq(userBranches.userId, userId),
    eq(userBranches.isActive, true),
    eq(branches.isActive, true),
  );

@Injectable()
export class BranchesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  listActiveByUserId(userId: string): Promise<BranchSummary[]> {
    return this.db
      .select(columns)
      .from(userBranches)
      .innerJoin(branches, linkToBranch)
      .where(accessibleBy(userId))
      .orderBy(asc(branches.name), asc(branches.id));
  }

  async findActiveByUserAndBranch(
    userId: string,
    branchId: string,
  ): Promise<BranchSummary | null> {
    const [branch] = await this.db
      .select(columns)
      .from(userBranches)
      .innerJoin(branches, linkToBranch)
      .where(and(accessibleBy(userId), eq(userBranches.branchId, branchId)))
      .limit(1);

    return branch ?? null;
  }
}
