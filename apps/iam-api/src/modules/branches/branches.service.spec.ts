import type { BranchesRepository } from './branches.repository.js';
import { BranchesService } from './branches.service.js';

const repository = {
  listActiveByUserId: vi.fn(),
  findActiveByUserAndBranch: vi.fn(),
};
const service = new BranchesService(
  repository as unknown as BranchesRepository,
);
const branch = { id: 'branch-1', name: 'Matriz' };

beforeEach(() => vi.resetAllMocks());

describe('BranchesService', () => {
  it.each([[[branch]], [[]]])('lista delegando: %j', async (found) => {
    repository.listActiveByUserId.mockResolvedValue(found);

    await expect(service.listActiveByUserId('user-1')).resolves.toBe(found);
    expect(repository.listActiveByUserId).toHaveBeenCalledExactlyOnceWith(
      'user-1',
    );
  });

  it.each([[branch], [null]])('busca delegando: %j', async (found) => {
    repository.findActiveByUserAndBranch.mockResolvedValue(found);

    await expect(
      service.findActiveByUserAndBranch('user-1', 'branch-1'),
    ).resolves.toBe(found);
    expect(
      repository.findActiveByUserAndBranch,
    ).toHaveBeenCalledExactlyOnceWith('user-1', 'branch-1');
  });
});
