import { Injectable } from '@nestjs/common';
import {
  BranchesRepository,
  type BranchSummary,
} from './branches.repository.js';

export type { BranchSummary };

@Injectable()
export class BranchesService {
  constructor(private readonly repository: BranchesRepository) {}

  listActiveByUserId(userId: string): Promise<BranchSummary[]> {
    return this.repository.listActiveByUserId(userId);
  }

  findActiveByUserAndBranch(
    userId: string,
    branchId: string,
  ): Promise<BranchSummary | null> {
    return this.repository.findActiveByUserAndBranch(userId, branchId);
  }
}
