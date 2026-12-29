import type { RateLimitRequest } from '../../../shared/rate-limit/rate-limit.types.js';

/** Identificador canônico do corpo ainda não validado, para a chave por conta. */
export function loginIdentifier({
  body,
}: RateLimitRequest): string | undefined {
  const raw = (body as { identifier?: unknown } | null | undefined)?.identifier;
  if (typeof raw !== 'string') return undefined;

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return undefined;

  // Passar por maiúsculas une variantes como `ſ` e `s`, que a busca trata como iguais.
  return trimmed.toUpperCase().toLowerCase();
}
