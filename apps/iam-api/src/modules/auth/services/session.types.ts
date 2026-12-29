export interface NewSession {
  sid: string;
  userId: string;
  familyHash: string;
  tokenHash: string;
}

export interface RotateSession extends NewSession {
  /** Hash que passa a valer se o `tokenHash` apresentado for o atual. */
  newTokenHash: string;
}

export type RotateResult =
  | { status: 'rotated'; ttlMs: number }
  | { status: 'grace' | 'reuse' | 'invalid' };
