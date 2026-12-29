import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PinoLogger } from 'nestjs-pino';
import type { Env } from '../../../config/env.schema.js';
import type { UsersService } from '../../users/users.service.js';
import {
  formatRefreshToken,
  generateRefreshToken,
  hashTokenPart,
  parseRefreshToken,
} from '../helpers/refresh-token.js';
import { AuthService } from './auth.service.js';
import type { PasswordService } from './password.service.js';
import type { SessionService } from './session.service.js';
import type { TokenService } from './token.service.js';

const user = {
  id: 'id-1',
  username: 'MARIA',
  passwordHash: 'hash-real',
  isActive: true,
  mustChangePassword: false,
};
const publicUser = {
  id: 'id-1',
  username: 'MARIA',
  mustChangePassword: false,
};
const accessToken = {
  accessToken: 'jwt',
  tokenType: 'Bearer',
  expiresIn: 900,
};
const dto = { identifier: 'maria', password: 'senha' };
const TTL = 604_800;
const GRACE = 10;

const users = { findByIdentifier: vi.fn(), findById: vi.fn() };
const passwords = { dummyHash: 'hash-dummy', verify: vi.fn() };
const tokens = { issueAccessToken: vi.fn() };
const sessions = {
  assertWritable: vi.fn(),
  create: vi.fn(),
  findUserId: vi.fn(),
  rotate: vi.fn(),
  revoke: vi.fn(),
};
const logger = { warn: vi.fn() };
const values: Record<string, number> = {
  REFRESH_TOKEN_TTL_SEC: TTL,
  REFRESH_REUSE_GRACE_SEC: GRACE,
};
const service = new AuthService(
  users as unknown as UsersService,
  passwords as unknown as PasswordService,
  tokens as unknown as TokenService,
  sessions as unknown as SessionService,
  { get: (key: string) => values[key] } as unknown as ConfigService<Env, true>,
  logger as unknown as PinoLogger,
);

const unavailable = () => new ServiceUnavailableException();

beforeEach(() => {
  vi.resetAllMocks();
  users.findByIdentifier.mockResolvedValue(user);
  users.findById.mockResolvedValue(user);
  passwords.verify.mockResolvedValue(true);
  tokens.issueAccessToken.mockResolvedValue(accessToken);
});

describe('AuthService.login', () => {
  const rejection = async () => {
    const error: unknown = await service.login(dto).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    return (error as UnauthorizedException).getResponse();
  };

  const nothingIssued = () => {
    expect(sessions.create).not.toHaveBeenCalled();
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  };

  it('retorna o token, os dados mínimos e o refresh, sem passwordHash', async () => {
    const { refresh, ...body } = await service.login(dto);

    expect(body).toStrictEqual({ ...accessToken, user: publicUser });
    expect(refresh.maxAgeSec).toBe(TTL);
    const parsed = parseRefreshToken(refresh.token)!;
    expect(sessions.create).toHaveBeenCalledExactlyOnceWith(
      {
        sid: parsed.sid,
        userId: 'id-1',
        familyHash: hashTokenPart(parsed.family),
        tokenHash: hashTokenPart(parsed.secret),
      },
      TTL,
    );
    expect(tokens.issueAccessToken).toHaveBeenCalledExactlyOnceWith(
      user,
      parsed.sid,
    );
    expect(users.findByIdentifier).toHaveBeenCalledExactlyOnceWith('maria');
    expect(passwords.verify).toHaveBeenCalledExactlyOnceWith(
      'hash-real',
      'senha',
    );
  });

  it('testa o Redis antes do banco e cria a sessão antes de assinar', async () => {
    await service.login(dto);

    const order = [
      sessions.assertWritable,
      users.findByIdentifier,
      sessions.create,
      tokens.issueAccessToken,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(order).toStrictEqual([...order].sort((a, b) => a - b));
  });

  it('com o Redis fora não consulta o banco nem verifica a senha', async () => {
    sessions.assertWritable.mockRejectedValue(unavailable());

    await expect(service.login(dto)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(users.findByIdentifier).not.toHaveBeenCalled();
    expect(passwords.verify).not.toHaveBeenCalled();
    nothingIssued();
  });

  it('não assina se a sessão não for gravada', async () => {
    sessions.create.mockRejectedValue(unavailable());

    await expect(service.login(dto)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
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
    nothingIssued();
  });

  it('rejeita usuário inativo com senha certa, após um verify', async () => {
    users.findByIdentifier.mockResolvedValue({ ...user, isActive: false });

    await rejection();

    expect(passwords.verify).toHaveBeenCalledOnce();
    nothingIssued();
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
    nothingIssued();
  });

  it('propaga erro do UsersService', async () => {
    users.findByIdentifier.mockRejectedValue(new Error('banco fora'));

    await expect(service.login(dto)).rejects.toThrow('banco fora');
  });
});

describe('AuthService.refresh', () => {
  const current = generateRefreshToken();
  const cookie = formatRefreshToken(current);
  const familyHash = hashTokenPart(current.family);

  beforeEach(() => {
    sessions.findUserId.mockResolvedValue('id-1');
    sessions.rotate.mockResolvedValue({ status: 'rotated', ttlMs: 1500 });
  });

  const expectInvalid = async (value: string | undefined = cookie) => {
    const error: unknown = await service
      .refresh(value)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).getResponse()).toStrictEqual({
      message: 'Sessão inválida ou expirada',
    });
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  };

  it('rotaciona: novo refresh com o mesmo sid e family', async () => {
    const { refresh, ...body } = await service.refresh(cookie);

    expect(body).toStrictEqual({ ...accessToken, user: publicUser });
    const next = parseRefreshToken(refresh!.token)!;
    expect(next).toMatchObject({ sid: current.sid, family: current.family });
    expect(next.secret).not.toBe(current.secret);
    // Segundos restantes, arredondados para cima.
    expect(refresh!.maxAgeSec).toBe(2);
    expect(sessions.rotate).toHaveBeenCalledExactlyOnceWith(
      {
        sid: current.sid,
        userId: 'id-1',
        familyHash,
        tokenHash: hashTokenPart(current.secret),
        newTokenHash: hashTokenPart(next.secret),
      },
      GRACE,
    );
    expect(tokens.issueAccessToken).toHaveBeenCalledExactlyOnceWith(
      user,
      current.sid,
    );
  });

  it('grace: access token sem refresh novo', async () => {
    sessions.rotate.mockResolvedValue({ status: 'grace' });

    await expect(service.refresh(cookie)).resolves.toStrictEqual({
      ...accessToken,
      user: publicUser,
    });
  });

  it('reuse: 401 e log com userId e sid, sem token nem hash', async () => {
    sessions.rotate.mockResolvedValue({ status: 'reuse' });

    await expectInvalid();

    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      { userId: 'id-1', sid: current.sid },
      expect.any(String),
    );
  });

  it('invalid: 401 sem log de reuso', async () => {
    sessions.rotate.mockResolvedValue({ status: 'invalid' });

    await expectInvalid();

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'lixo'])(
    'cookie %j: 401 sem tocar no Redis',
    async (value) => {
      await expect(service.refresh(value)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(sessions.findUserId).not.toHaveBeenCalled();
    },
  );

  it('sessão inexistente: 401 sem consultar o banco', async () => {
    sessions.findUserId.mockResolvedValue(null);

    await expectInvalid();

    expect(users.findById).not.toHaveBeenCalled();
  });

  it.each([
    ['inexistente', null],
    ['inativo', { ...user, isActive: false }],
  ])('usuário %s: revoga e não rotaciona', async (_case, found) => {
    users.findById.mockResolvedValue(found);

    await expectInvalid();

    expect(sessions.revoke).toHaveBeenCalledExactlyOnceWith(
      current.sid,
      familyHash,
    );
    expect(sessions.rotate).not.toHaveBeenCalled();
  });

  it('erro do banco não consome o token', async () => {
    users.findById.mockRejectedValue(new Error('banco fora'));

    await expect(service.refresh(cookie)).rejects.toThrow('banco fora');
    expect(sessions.rotate).not.toHaveBeenCalled();
    expect(sessions.revoke).not.toHaveBeenCalled();
  });
});

describe('AuthService.logout', () => {
  const current = generateRefreshToken();
  const cookie = formatRefreshToken(current);

  it('revoga a sessão do token e é idempotente', async () => {
    sessions.revoke.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(service.logout(cookie)).resolves.toBeUndefined();
    await expect(service.logout(cookie)).resolves.toBeUndefined();

    expect(sessions.revoke).toHaveBeenCalledWith(
      current.sid,
      hashTokenPart(current.family),
    );
  });

  it.each([undefined, 'lixo'])('cookie %j: nada a revogar', async (value) => {
    await service.logout(value);

    expect(sessions.revoke).not.toHaveBeenCalled();
  });

  it('propaga o 503', async () => {
    sessions.revoke.mockRejectedValue(unavailable());

    await expect(service.logout(cookie)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
