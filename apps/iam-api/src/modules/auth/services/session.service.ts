import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { PinoLogger } from 'nestjs-pino';
import { REDIS } from '../../../shared/redis/redis.module.js';
import type {
  NewSession,
  RotateResult,
  RotateSession,
} from './session.types.js';

const SESSION_PREFIX = 'auth:session:';
const INDEX_PREFIX = 'auth:user-session:';
const PROBE_KEY = 'auth:probe';

const PRE_AUTH_PREFIX = 'auth:pre-auth:';

const sessionKey = (sid: string) => `${SESSION_PREFIX}${sid}`;
const indexKey = (userId: string) => `${INDEX_PREFIX}${userId}`;

// Os scripts de criar e revogar montam um nome de chave dentro do Lua: funciona
// em Redis de um nó, não em Redis Cluster.

// Consome o pre-auth, cria a sessão e derruba a anterior do mesmo usuário.
const CREATE_SCRIPT = `
-- Pre-auth já usado: não toca na sessão existente.
if not redis.call('SET', KEYS[3], '1', 'NX', 'EX', ARGV[8]) then return 0 end
local old = redis.call('GET', KEYS[1])
if old then redis.call('DEL', ARGV[6] .. old) end
redis.call('HSET', KEYS[2], 'userId', ARGV[2], 'branchId', ARGV[7], 'familyHash', ARGV[3], 'tokenHash', ARGV[4])
redis.call('EXPIRE', KEYS[2], ARGV[5])
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[5])
return 1
`;

// O relógio é o do Redis, para várias instâncias da API não divergirem.
// HSET preserva o TTL: a expiração é absoluta, contada a partir do login.
const ROTATE_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'familyHash', 'tokenHash', 'prevHash', 'rotatedAt')
-- Sessão inexistente ou token forjado: não mexe em nada.
if not s[1] or s[1] ~= ARGV[2] then return { 'invalid' } end
-- Sessão substituída por outro login.
if redis.call('GET', KEYS[2]) ~= ARGV[1] then
  redis.call('DEL', KEYS[1])
  return { 'invalid' }
end

local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)

if s[2] == ARGV[3] then
  redis.call('HSET', KEYS[1], 'tokenHash', ARGV[4], 'prevHash', ARGV[3], 'rotatedAt', now)
  return { 'rotated', redis.call('PTTL', KEYS[1]) }
end

-- A tolerância não renova rotatedAt: a janela não se estende.
if s[3] == ARGV[3] and now - tonumber(s[4]) < tonumber(ARGV[5]) then
  return { 'grace' }
end

redis.call('DEL', KEYS[1], KEYS[2])
return { 'reuse' }
`;

const REVOKE_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'userId', 'familyHash')
if not s[2] or s[2] ~= ARGV[2] then return 0 end
redis.call('DEL', KEYS[1])
local index = ARGV[3] .. s[1]
-- Não apagar o índice se ele já aponta para uma sessão mais nova.
if redis.call('GET', index) == ARGV[1] then redis.call('DEL', index) end
return 1
`;

/**
 * Sessões no Redis. Fail-closed, ao contrário do rate limit: qualquer erro do
 * Redis vira 503, para nunca emitir token sem a sessão gravada.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly logger: PinoLogger,
  ) {}

  /** Testa a escrita antes de o login verificar a senha. */
  async assertWritable(): Promise<void> {
    await this.run(() => this.redis.set(PROBE_KEY, '1', 'PX', 1000));
  }

  /** `false`, sem alterar nada, se o pre-auth token já foi consumido. */
  async create(
    session: NewSession,
    ttlSec: number,
    preAuth: { jti: string; ttlSec: number },
  ): Promise<boolean> {
    const { sid, userId, branchId, familyHash, tokenHash } = session;

    const created = await this.run(() =>
      this.redis.eval(
        CREATE_SCRIPT,
        3,
        indexKey(userId),
        sessionKey(sid),
        `${PRE_AUTH_PREFIX}${preAuth.jti}`,
        sid,
        userId,
        familyHash,
        tokenHash,
        ttlSec,
        SESSION_PREFIX,
        branchId,
        preAuth.ttlSec,
      ),
    );

    return created === 1;
  }

  /**
   * Só leitura: `null` se a sessão não existe ou o `family` não confere.
   * `branchId` é `null` em sessões criadas antes da seleção de filial.
   */
  async findSession(
    sid: string,
    familyHash: string,
  ): Promise<{ userId: string; branchId: string | null } | null> {
    const [userId, branchId, stored] = await this.run(() =>
      this.redis.hmget(sessionKey(sid), 'userId', 'branchId', 'familyHash'),
    );

    return userId && stored === familyHash ? { userId, branchId } : null;
  }

  async rotate(input: RotateSession, graceSec: number): Promise<RotateResult> {
    const { sid, userId, familyHash, tokenHash, newTokenHash } = input;

    const [status, ttlMs] = (await this.run(() =>
      this.redis.eval(
        ROTATE_SCRIPT,
        2,
        sessionKey(sid),
        indexKey(userId),
        sid,
        familyHash,
        tokenHash,
        newTokenHash,
        graceSec * 1000,
      ),
    )) as [RotateResult['status'], number?];

    return status === 'rotated' ? { status, ttlMs: ttlMs! } : { status };
  }

  /** `false` quando não havia o que revogar. */
  async revoke(sid: string, familyHash: string): Promise<boolean> {
    const removed = await this.run(() =>
      this.redis.eval(
        REVOKE_SCRIPT,
        1,
        sessionKey(sid),
        sid,
        familyHash,
        INDEX_PREFIX,
      ),
    );

    return removed === 1;
  }

  private async run<T>(command: () => Promise<T>): Promise<T> {
    try {
      return await command();
    } catch (error) {
      // O erro do ioredis carrega os argumentos do comando, que incluem hashes:
      // só nome e mensagem vão para o log, e o objeto não segue como `cause`.
      const { name, message } = error as Error;
      this.logger.error(
        { errorName: name, errorMessage: message },
        'Sessão indisponível (fail-closed)',
      );
      throw new ServiceUnavailableException({
        message: 'Serviço temporariamente indisponível. Tente novamente.',
      });
    }
  }
}
