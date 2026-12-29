import type { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

describe('UsersService.findByIdentifier', () => {
  const repository = {
    findByEmail: vi.fn(),
    findByUsername: vi.fn(),
  };
  const service = new UsersService(repository as unknown as UsersRepository);

  beforeEach(() => {
    vi.resetAllMocks();
    repository.findByEmail.mockResolvedValue(null);
    repository.findByUsername.mockResolvedValue(null);
  });

  it('busca e-mail só por e-mail, em lowercase', async () => {
    await service.findByIdentifier('  Maria@Hotel.COM ');

    expect(repository.findByEmail).toHaveBeenCalledExactlyOnceWith(
      'maria@hotel.com',
    );
    expect(repository.findByUsername).not.toHaveBeenCalled();
  });

  it('busca username só por username, em UPPERCASE', async () => {
    await service.findByIdentifier('  Maria ');

    expect(repository.findByUsername).toHaveBeenCalledExactlyOnceWith('MARIA');
    expect(repository.findByEmail).not.toHaveBeenCalled();
  });

  it('trata "@" sem formato de e-mail como username', async () => {
    await service.findByIdentifier('maria@');

    expect(repository.findByUsername).toHaveBeenCalledExactlyOnceWith('MARIA@');
    expect(repository.findByEmail).not.toHaveBeenCalled();
  });

  it('não tenta por username quando o e-mail não existe', async () => {
    await expect(service.findByIdentifier('x@hotel.com')).resolves.toBeNull();

    expect(repository.findByUsername).not.toHaveBeenCalled();
  });
});

describe('UsersService.findById', () => {
  it('delega ao repositório', async () => {
    const repository = { findById: vi.fn().mockResolvedValue(null) };
    const service = new UsersService(repository as unknown as UsersRepository);

    await expect(service.findById('id-1')).resolves.toBeNull();
    expect(repository.findById).toHaveBeenCalledExactlyOnceWith('id-1');
  });
});
