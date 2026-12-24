import { UnauthorizedException } from '@nestjs/common';
import type { UsersService } from '../../users/users.service.js';
import { AuthService } from './auth.service.js';
import type { PasswordService } from './password.service.js';
import type { TokenService } from './token.service.js';

const user = {
  id: 'id-1',
  username: 'MARIA',
  passwordHash: 'hash-real',
  isActive: true,
  mustChangePassword: false,
};
const dto = { identifier: 'maria', password: 'senha' };

describe('AuthService.login', () => {
  const users = { findByIdentifier: vi.fn() };
  const passwords = { dummyHash: 'hash-dummy', verify: vi.fn() };
  const tokens = { issueAccessToken: vi.fn() };
  const service = new AuthService(
    users as unknown as UsersService,
    passwords as unknown as PasswordService,
    tokens as unknown as TokenService,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    users.findByIdentifier.mockResolvedValue(user);
    passwords.verify.mockResolvedValue(true);
    tokens.issueAccessToken.mockResolvedValue({
      accessToken: 'jwt',
      tokenType: 'Bearer',
      expiresIn: 900,
    });
  });

  const rejection = async () => {
    const error: unknown = await service.login(dto).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    return (error as UnauthorizedException).getResponse();
  };

  it('retorna o token e os dados mínimos, sem passwordHash', async () => {
    await expect(service.login(dto)).resolves.toStrictEqual({
      accessToken: 'jwt',
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'id-1', username: 'MARIA', mustChangePassword: false },
    });
    expect(tokens.issueAccessToken).toHaveBeenCalledExactlyOnceWith({
      id: 'id-1',
      username: 'MARIA',
    });
    expect(users.findByIdentifier).toHaveBeenCalledExactlyOnceWith('maria');
    expect(passwords.verify).toHaveBeenCalledExactlyOnceWith(
      'hash-real',
      'senha',
    );
  });

  it('informa mustChangePassword', async () => {
    users.findByIdentifier.mockResolvedValue({
      ...user,
      mustChangePassword: true,
    });

    await expect(service.login(dto)).resolves.toMatchObject({
      user: expect.objectContaining({ mustChangePassword: true }),
    });
  });

  it('verifica o dummyHash quando o usuário não existe', async () => {
    users.findByIdentifier.mockResolvedValue(null);
    passwords.verify.mockResolvedValue(false);

    await rejection();

    expect(passwords.verify).toHaveBeenCalledExactlyOnceWith(
      'hash-dummy',
      'senha',
    );
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  });

  it('rejeita usuário inativo com senha certa, após um verify', async () => {
    users.findByIdentifier.mockResolvedValue({ ...user, isActive: false });

    await rejection();

    expect(passwords.verify).toHaveBeenCalledOnce();
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  });

  it('responde igual nos três casos de 401', async () => {
    users.findByIdentifier.mockResolvedValueOnce(null);
    const missing = await rejection();

    users.findByIdentifier.mockResolvedValueOnce({ ...user, isActive: false });
    const inactive = await rejection();

    passwords.verify.mockResolvedValueOnce(false);
    const wrongPassword = await rejection();

    expect(missing).toEqual({ message: 'Credenciais inválidas' });
    expect(inactive).toEqual(missing);
    expect(wrongPassword).toEqual(missing);
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  });

  it('propaga erro do UsersService', async () => {
    users.findByIdentifier.mockRejectedValue(new Error('banco fora'));

    await expect(service.login(dto)).rejects.toThrow('banco fora');
  });
});
