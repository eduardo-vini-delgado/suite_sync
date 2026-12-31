import { z } from 'zod';

export const selectBranchSchema = z.object({
  branchId: z.uuid(),
});

export type SelectBranchDto = z.infer<typeof selectBranchSchema>;
