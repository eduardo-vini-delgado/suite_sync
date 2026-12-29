import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** `sid` e `family` são fixos na sessão; `secret` muda a cada rotação. */
export interface RefreshToken {
  sid: string;
  family: string;
  secret: string;
}

// UUID seguido de dois blocos de 32 bytes em base64url. A validação acontece
// antes de o `sid` entrar no nome de uma chave do Redis.
const FORMAT =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

const randomPart = () => randomBytes(32).toString('base64url');

export function generateRefreshToken(): RefreshToken {
  return { sid: randomUUID(), family: randomPart(), secret: randomPart() };
}

export function rotateRefreshToken(token: RefreshToken): RefreshToken {
  return { ...token, secret: randomPart() };
}

export function formatRefreshToken({
  sid,
  family,
  secret,
}: RefreshToken): string {
  return `${sid}.${family}.${secret}`;
}

export function parseRefreshToken(
  value: string | undefined,
): RefreshToken | null {
  const match = value === undefined ? null : FORMAT.exec(value);
  if (!match) return null;

  const [, sid, family, secret] = match;
  return { sid, family, secret };
}

/** Só o hash vai para o Redis. */
export function hashTokenPart(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
