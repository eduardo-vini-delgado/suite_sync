import {
  formatRefreshToken,
  generateRefreshToken,
  hashTokenPart,
  parseRefreshToken,
  rotateRefreshToken,
} from './refresh-token.js';

describe('refresh token', () => {
  it('gera <uuid>.<family>.<secret> e lê de volta', () => {
    const token = generateRefreshToken();
    const value = formatRefreshToken(token);

    expect(value).toMatch(/^[0-9a-f-]{36}\.[\w-]{43}\.[\w-]{43}$/);
    expect(parseRefreshToken(value)).toStrictEqual(token);
  });

  it('gera tokens diferentes a cada chamada', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();

    expect(a.sid).not.toBe(b.sid);
    expect(a.family).not.toBe(b.family);
    expect(a.secret).not.toBe(b.secret);
  });

  it('a rotação preserva sid e family e troca o secret', () => {
    const token = generateRefreshToken();
    const next = rotateRefreshToken(token);

    expect(next).toMatchObject({ sid: token.sid, family: token.family });
    expect(next.secret).not.toBe(token.secret);
  });

  const valid = formatRefreshToken(generateRefreshToken());
  const [sid, family, secret] = valid.split('.');

  it.each([
    undefined,
    '',
    'texto',
    `${sid}.${family}`,
    `${valid}.extra`,
    `${valid}\n`,
    ` ${valid}`,
    `nao-e-uuid.${family}.${secret}`,
    `${sid}:x.${family}.${secret}`,
    `${sid}.${family.slice(1)}.${secret}`,
    `${sid}.${family}.${secret}a`,
    `${sid}.${family}.${'*'.repeat(43)}`,
  ])('rejeita entrada malformada %#', (value) => {
    expect(parseRefreshToken(value)).toBeNull();
  });

  it('o hash é SHA-256 determinístico em hex', () => {
    expect(hashTokenPart('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
