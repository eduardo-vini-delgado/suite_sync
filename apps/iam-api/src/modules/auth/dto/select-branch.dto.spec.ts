import { randomUUID } from 'node:crypto';
import { selectBranchSchema } from './select-branch.dto.js';

describe('selectBranchSchema', () => {
  it('aceita um UUID', () => {
    const branchId = randomUUID();

    expect(selectBranchSchema.parse({ branchId })).toStrictEqual({ branchId });
  });

  it.each([
    ['ausente', {}],
    ['não UUID', { branchId: 'matriz' }],
    ['vazio', { branchId: '' }],
    ['tipo errado', { branchId: 1 }],
    ['corpo ausente', undefined],
  ])('rejeita: %s', (_case, value) => {
    expect(selectBranchSchema.safeParse(value).success).toBe(false);
  });
});
