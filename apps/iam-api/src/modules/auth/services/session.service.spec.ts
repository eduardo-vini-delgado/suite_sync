import { ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { PinoLogger } from 'nestjs-pino';
import { SessionService } from './session.service.js';

describe('SessionService', () => {
  const redis = { set: vi.fn(), eval: vi.fn(), hmget: vi.fn() };
  const logger = { error: vi.fn() };
  const service = new SessionService(
    redis as unknown as Redis,
    logger as unknown as PinoLogger,
  );
  const session = {
    sid: 'sid-1',
    userId: 'user-1',
    branchId: 'branch-1',
    familyHash: 'family-hash',
    tokenHash: 'token-hash',
  };
  const { branchId: _branchId, ...stored } = session;
  const rotation = { ...stored, newTokenHash: 'new-hash' };
  const preAuth = { jti: 'jti-1', ttlSec: 30 };

  beforeEach(() => vi.resetAllMocks());

  it('assertWritable grava a chave de teste por 1 s', async () => {
    await service.assertWritable();

    expect(redis.set).toHaveBeenCalledExactlyOnceWith(
      'auth:probe',
      '1',
      'PX',
      1000,
    );
  });

  it('create passa índice, sessão, marcador, filial e TTLs ao script', async () => {
    redis.eval.mockResolvedValue(1);

    await expect(service.create(session, 60, preAuth)).resolves.toBe(true);

    expect(redis.eval).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      3,
      'auth:user-session:user-1',
      'auth:session:sid-1',
      'auth:pre-auth:jti-1',
      'sid-1',
      'user-1',
      'family-hash',
      'token-hash',
      60,
      'auth:session:',
      'branch-1',
      30,
    );
  });

  it('create devolve false com o pre-auth já consumido', async () => {
    redis.eval.mockResolvedValue(0);

    await expect(service.create(session, 60, preAuth)).resolves.toBe(false);
  });

  it.each([
    [
      ['user-1', 'branch-1', 'family-hash'],
      { userId: 'user-1', branchId: 'branch-1' },
    ],
    [['user-1', null, 'family-hash'], { userId: 'user-1', branchId: null }],
    [['user-1', 'branch-1', 'outro-hash'], null],
    [[null, null, null], null],
  ])('findSession com %j devolve %j', async (reply, expected) => {
    redis.hmget.mockResolvedValue(reply);

    await expect(
      service.findSession('sid-1', 'family-hash'),
    ).resolves.toStrictEqual(expected);
    expect(redis.hmget).toHaveBeenCalledExactlyOnceWith(
      'auth:session:sid-1',
      'userId',
      'branchId',
      'familyHash',
    );
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('rotate passa os hashes e a tolerância em ms', async () => {
    redis.eval.mockResolvedValue(['rotated', 5000]);

    await expect(service.rotate(rotation, 10)).resolves.toStrictEqual({
      status: 'rotated',
      ttlMs: 5000,
    });
    expect(redis.eval).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      2,
      'auth:session:sid-1',
      'auth:user-session:user-1',
      'sid-1',
      'family-hash',
      'token-hash',
      'new-hash',
      10_000,
    );
  });

  it.each(['grace', 'reuse', 'invalid'])('rotate traduz %s', async (status) => {
    redis.eval.mockResolvedValue([status]);

    await expect(service.rotate(rotation, 10)).resolves.toStrictEqual({
      status,
    });
  });

  it.each([
    [1, true],
    [0, false],
  ])('revoke traduz %i para %s', async (reply, expected) => {
    redis.eval.mockResolvedValue(reply);

    await expect(service.revoke('sid-1', 'family-hash')).resolves.toBe(
      expected,
    );
    expect(redis.eval).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      1,
      'auth:session:sid-1',
      'sid-1',
      'family-hash',
      'auth:user-session:',
    );
  });

  it.each([
    ['assertWritable', () => service.assertWritable()],
    ['create', () => service.create(session, 60, preAuth)],
    ['findSession', () => service.findSession('sid-1', 'family-hash')],
    ['rotate', () => service.rotate(rotation, 10)],
    ['revoke', () => service.revoke('sid-1', 'family-hash')],
  ])('%s: erro do Redis vira 503, sem argumentos no log', async (_op, call) => {
    const failure = Object.assign(new Error('fora do ar'), {
      command: { args: ['token-hash', 'family-hash'] },
    });
    redis.set.mockRejectedValue(failure);
    redis.eval.mockRejectedValue(failure);
    redis.hmget.mockRejectedValue(failure);

    const error: unknown = await call().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toStrictEqual({
      message: 'Serviço temporariamente indisponível. Tente novamente.',
    });
    expect((error as Error).cause).toBeUndefined();
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { errorName: 'Error', errorMessage: 'fora do ar' },
      'Sessão indisponível (fail-closed)',
    );
  });
});
