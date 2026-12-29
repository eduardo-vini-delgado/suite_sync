export interface RefreshCookieOptions {
  name: string;
  sameSite: 'strict' | 'lax';
  secure: boolean;
}

// Sem `Domain`: o cookie fica restrito ao host da API. Se um gateway publicar a
// API sob um prefixo, o `Path` precisa acompanhar.
const PATH = '/auth';

export function serializeRefreshCookie(
  { name, sameSite, secure }: RefreshCookieOptions,
  value: string,
  maxAgeSec: number,
): string {
  return [
    `${name}=${value}`,
    `Max-Age=${maxAgeSec}`,
    `Path=${PATH}`,
    'HttpOnly',
    ...(secure ? ['Secure'] : []),
    `SameSite=${sameSite === 'lax' ? 'Lax' : 'Strict'}`,
  ].join('; ');
}

/** Mesmos atributos da emissão, para o navegador apagar o cookie certo. */
export function clearRefreshCookie(options: RefreshCookieOptions): string {
  return serializeRefreshCookie(options, '', 0);
}

/** Primeira ocorrência do nome exato. Nunca lança. */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  for (const pair of header?.split(';') ?? []) {
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }
  return undefined;
}
