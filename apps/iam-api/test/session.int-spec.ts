import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { PinoLogger } from 'nestjs-pino';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import type { NewSession } from '../src/modules/auth/services/session.types.js';
import { createRedisClient } from '../src/shared/redis/redis.client.js';
import { waitForRedis } from './redis-helpers.js';

const TTL = 60;
const GRACE = 10;

describe('SessionService (Redis)', () => {
  const logger = { error: vi.fn() };
  const keys = new Set<string>();
  let redis: Redis;
  let service: SessionService;

  const sessionKey = (sid: string) => `auth:session:${sid}`;
  const indexKey = (userId: string) => `auth:user-session:${userId}`;

  const markerKey = (jti: string) => `auth:pre-auth:${jti}`;

  /** Um pre-auth novo, com o marcador registrado para a limpeza. */
  const preAuth = () => {
    const jti = randomUUID();
    keys.add(markerKey(jti));
    return { jti, ttlSec: 30 };
  };

  const open = async (userId: string = randomUUID()) => {
    const session: NewSession = {
      sid: randomUUID(),
      userId,
      branchId: randomUUID(),
      familyHash: randomUUID(),
      tokenHash: 'h0',
    };
    keys.add(sessionKey(session.sid)).add(indexKey(userId));
    await expect(service.create(session, TTL, preAuth())).resolves.toBe(true);
    return session;
  };

  const rotate = (
    session: NewSession,
    tokenHash: string,
    newTokenHash: string,
    grace = GRACE,
  ) => service.rotate({ ...session, tokenHash, newTokenHash }, grace);

  /** Recua o `rotatedAt` para sair da janela sem `sleep`. */
  const leaveGrace = async ({ sid }: NewSession) => {
    const rotatedAt = Number(await redis.hget(sessionKey(sid), 'rotatedAt'));
    await redis.hset(sessionKey(sid), 'rotatedAt', rotatedAt - GRACE * 1000);
  };

  const exists = async ({ sid, userId }: NewSession) => [
    await redis.exists(sessionKey(sid)),
    await redis.exists(indexKey(userId)),
  ];

  beforeAll(async () => {
    redis = createRedisClient(process.env.REDIS_URL!);
    await waitForRedis(redis);
    service = new SessionService(redis, logger as unknown as PinoLogger);
  });

  afterAll(async () => {
    if (keys.size > 0) await redis.del(...keys);
    await redis.quit();
  });

  afterEach(() => expect(logger.error).not.toHaveBeenCalled());

  it('assertWritable deixa uma chave que expira', async () => {
    await service.assertWritable();

    expect(await redis.pttl('auth:probe')).toBeLessThanOrEqual(1000);
  });

  it('create grava as duas chaves com TTL', async () => {
    const session = await open();

    expect(await redis.hgetall(sessionKey(session.sid))).toStrictEqual({
      userId: session.userId,
      branchId: session.branchId,
      familyHash: session.familyHash,
      tokenHash: 'h0',
    });
    expect(await redis.get(indexKey(session.userId))).toBe(session.sid);
    expect(await redis.ttl(sessionKey(session.sid))).toBeGreaterThan(TTL - 3);
    expect(await redis.ttl(indexKey(session.userId))).toBeGreaterThan(TTL - 3);
  });

  it('o segundo create apaga a sessão anterior', async () => {
    const first = await open();
    const second = await open(first.userId);

    expect(await redis.exists(sessionKey(first.sid))).toBe(0);
    expect(await redis.get(indexKey(first.userId))).toBe(second.sid);
    await expect(rotate(first, 'h0', 'h1')).resolves.toStrictEqual({
      status: 'invalid',
    });
    expect(await exists(second)).toStrictEqual([1, 1]);
  });

  it('o mesmo jti não cria outra sessão nem toca na existente', async () => {
    const userId = randomUUID();
    const used = preAuth();
    const first = await open(userId);
    const second = { ...first, sid: randomUUID(), tokenHash: 'outro' };
    const third = { ...first, sid: randomUUID() };
    keys.add(sessionKey(second.sid)).add(sessionKey(third.sid));
    await expect(service.create(second, TTL, used)).resolves.toBe(true);
    const before = await redis.hgetall(sessionKey(second.sid));

    await expect(service.create(third, TTL, used)).resolves.toBe(false);

    expect(await redis.get(indexKey(userId))).toBe(second.sid);
    expect(await redis.hgetall(sessionKey(second.sid))).toStrictEqual(before);
    expect(await redis.exists(sessionKey(third.sid))).toBe(0);
    const ttl = await redis.ttl(markerKey(used.jti));
    expect(ttl).toBeGreaterThan(used.ttlSec - 3);
    expect(ttl).toBeLessThanOrEqual(used.ttlSec);
  });

  it('10 criações em paralelo com o mesmo jti: exatamente uma', async () => {
    const userId = randomUUID();
    const used = preAuth();

    const results = await Promise.all(
      Array.from({ length: 10 }, () => {
        const sid = randomUUID();
        keys.add(sessionKey(sid)).add(indexKey(userId));
        return service.create(
          {
            sid,
            userId,
            branchId: randomUUID(),
            familyHash: 'f',
            tokenHash: 'h0',
          },
          TTL,
          used,
        );
      }),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('findSession exige o family correto', async () => {
    const session = await open();

    await expect(
      service.findSession(session.sid, session.familyHash),
    ).resolves.toStrictEqual({
      userId: session.userId,
      branchId: session.branchId,
    });
    await expect(service.findSession(session.sid, 'outro')).resolves.toBeNull();
    await expect(
      service.findSession(randomUUID(), session.familyHash),
    ).resolves.toBeNull();
  });

  it('token atual: rotaciona e preserva o TTL', async () => {
    const session = await open();
    await redis.expire(sessionKey(session.sid), 30);

    const result = await rotate(session, 'h0', 'h1');

    expect(result.status).toBe('rotated');
    const { ttlMs } = result as { ttlMs: number };
    expect(ttlMs).toBeGreaterThan(27_000);
    expect(ttlMs).toBeLessThanOrEqual(30_000);
    expect(await redis.ttl(sessionKey(session.sid))).toBeLessThanOrEqual(30);
    expect(
      await redis.hmget(sessionKey(session.sid), 'tokenHash', 'prevHash'),
    ).toStrictEqual(['h1', 'h0']);
    expect(await redis.hget(sessionKey(session.sid), 'branchId')).toBe(
      session.branchId,
    );
  });

  it('token anterior dentro da janela: grace, sem alterar', async () => {
    const session = await open();
    await rotate(session, 'h0', 'h1');
    const before = await redis.hgetall(sessionKey(session.sid));

    await expect(rotate(session, 'h0', 'h2')).resolves.toStrictEqual({
      status: 'grace',
    });
    expect(await redis.hgetall(sessionKey(session.sid))).toStrictEqual(before);
  });

  it('token anterior fora da janela: reuse, revoga', async () => {
    const session = await open();
    await rotate(session, 'h0', 'h1');
    await leaveGrace(session);

    await expect(rotate(session, 'h0', 'h2')).resolves.toStrictEqual({
      status: 'reuse',
    });
    expect(await exists(session)).toStrictEqual([0, 0]);
  });

  it('token mais antigo com family certo: reuse, revoga', async () => {
    const session = await open();
    await rotate(session, 'h0', 'h1');
    await rotate(session, 'h1', 'h2');

    await expect(rotate(session, 'h0', 'h3')).resolves.toStrictEqual({
      status: 'reuse',
    });
    expect(await exists(session)).toStrictEqual([0, 0]);
  });

  it('family errado ou sessão inexistente: invalid, sem alterar', async () => {
    const session = await open();

    await expect(
      rotate({ ...session, familyHash: 'forjado' }, 'h0', 'h1'),
    ).resolves.toStrictEqual({ status: 'invalid' });
    await expect(
      rotate({ ...session, sid: randomUUID() }, 'h0', 'h1'),
    ).resolves.toStrictEqual({ status: 'invalid' });
    expect(await redis.hget(sessionKey(session.sid), 'tokenHash')).toBe('h0');
    expect(await exists(session)).toStrictEqual([1, 1]);
  });

  it.each([
    [GRACE, { rotated: 1, grace: 9 }],
    // A primeira revoga a sessão; as demais já não a encontram.
    [0, { rotated: 1, reuse: 1, invalid: 8 }],
  ])('10 rotações em paralelo, tolerância %i s', async (grace, expected) => {
    const session = await open();

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        rotate(session, 'h0', `h1-${i}`, grace),
      ),
    );

    const count: Record<string, number> = {};
    for (const { status } of results) count[status] = (count[status] ?? 0) + 1;
    expect(count).toStrictEqual(expected);
  });

  it('revoke apaga sessão e índice, uma vez só', async () => {
    const session = await open();

    await expect(service.revoke(session.sid, 'forjado')).resolves.toBe(false);
    expect(await exists(session)).toStrictEqual([1, 1]);

    await expect(service.revoke(session.sid, session.familyHash)).resolves.toBe(
      true,
    );
    expect(await exists(session)).toStrictEqual([0, 0]);
    await expect(service.revoke(session.sid, session.familyHash)).resolves.toBe(
      false,
    );
  });

  it('revoke de sessão antiga não apaga o índice da nova', async () => {
    const old = await open();
    const current = await open(old.userId);
    // Recria a antiga, como se ainda existisse quando o índice já mudou.
    await redis.hset(sessionKey(old.sid), {
      userId: old.userId,
      familyHash: old.familyHash,
    });

    await expect(service.revoke(old.sid, old.familyHash)).resolves.toBe(true);

    expect(await redis.get(indexKey(old.userId))).toBe(current.sid);
    expect(await exists(current)).toStrictEqual([1, 1]);
  });

  it('logins em paralelo deixam exatamente uma sessão', async () => {
    const userId = randomUUID();

    const sessions = await Promise.all(
      Array.from({ length: 10 }, () => open(userId)),
    );

    const alive = [];
    for (const { sid } of sessions) {
      if (await redis.exists(sessionKey(sid))) alive.push(sid);
    }
    expect(alive).toStrictEqual([await redis.get(indexKey(userId))]);
  });
});
