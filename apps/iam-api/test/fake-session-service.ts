/**
 * Sessões em memória para os e2e, sem expiração. A semântica dos scripts Lua é
 * testada contra o Redis real em `session.int-spec.ts`.
 */
import type { SessionService } from '../src/modules/auth/services/session.service.js';
import type {
  NewSession,
  RotateResult,
  RotateSession,
} from '../src/modules/auth/services/session.types.js';

interface StoredSession {
  userId: string;
  branchId: string;
  familyHash: string;
  tokenHash: string;
  prevHash?: string;
  inGrace?: boolean;
}

type PublicMethods = { [K in keyof SessionService]: SessionService[K] };

export class FakeSessionService implements PublicMethods {
  private readonly sessions = new Map<string, StoredSession>();
  private readonly active = new Map<string, string>();
  private readonly consumed = new Set<string>();

  clear(): void {
    this.sessions.clear();
    this.active.clear();
    this.consumed.clear();
  }

  /** Encerra a janela de tolerância das rotações já feitas. */
  expireGrace(): void {
    for (const session of this.sessions.values()) session.inGrace = false;
  }

  async assertWritable(): Promise<void> {}

  async create(
    { sid, userId, branchId, familyHash, tokenHash }: NewSession,
    _ttlSec: number,
    preAuth: { jti: string; ttlSec: number },
  ): Promise<boolean> {
    if (this.consumed.has(preAuth.jti)) return false;
    this.consumed.add(preAuth.jti);

    const old = this.active.get(userId);
    if (old) this.sessions.delete(old);
    this.sessions.set(sid, { userId, branchId, familyHash, tokenHash });
    this.active.set(userId, sid);
    return true;
  }

  async findSession(
    sid: string,
    familyHash: string,
  ): Promise<{ userId: string; branchId: string | null } | null> {
    const session = this.sessions.get(sid);
    return session?.familyHash === familyHash
      ? { userId: session.userId, branchId: session.branchId }
      : null;
  }

  async rotate(input: RotateSession, graceSec: number): Promise<RotateResult> {
    const session = this.sessions.get(input.sid);
    if (!session || session.familyHash !== input.familyHash) {
      return { status: 'invalid' };
    }
    if (session.tokenHash === input.tokenHash) {
      session.prevHash = session.tokenHash;
      session.tokenHash = input.newTokenHash;
      session.inGrace = graceSec > 0;
      return { status: 'rotated', ttlMs: 604_800_000 };
    }
    if (session.prevHash === input.tokenHash && session.inGrace) {
      return { status: 'grace' };
    }
    this.sessions.delete(input.sid);
    this.active.delete(session.userId);
    return { status: 'reuse' };
  }

  async revoke(sid: string, familyHash: string): Promise<boolean> {
    const session = this.sessions.get(sid);
    if (!session || session.familyHash !== familyHash) return false;
    this.sessions.delete(sid);
    if (this.active.get(session.userId) === sid) {
      this.active.delete(session.userId);
    }
    return true;
  }
}
