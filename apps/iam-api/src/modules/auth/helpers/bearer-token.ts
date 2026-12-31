// O esquema não diferencia caixa (RFC 7235); o token não tem espaços.
const BEARER = /^Bearer +(\S+)$/i;

/** `null` se o header está ausente ou não é `Bearer <token>`. */
export function readBearerToken(header: string | undefined): string | null {
  return header?.match(BEARER)?.[1] ?? null;
}
