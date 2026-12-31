export interface NewSession {
  sid: string;
  userId: string;
  branchId: string;
  familyHash: string;
  tokenHash: string;
}

// A rotação não recebe a filial: o hash já guardado é preservado.
export interface RotateSession extends Omit<NewSession, 'branchId'> {
  /** Hash que passa a valer se o `tokenHash` apresentado for o atual. */
  newTokenHash: string;
}

export type RotateResult =
  | { status: 'rotated'; ttlMs: number }
  | { status: 'grace' | 'reuse' | 'invalid' };
