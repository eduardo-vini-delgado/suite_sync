import { readBearerToken } from './bearer-token.js';

describe('readBearerToken', () => {
  it.each(['Bearer a.b.c', 'bearer a.b.c', 'BEARER  a.b.c'])(
    'lê o token de %j',
    (header) => {
      expect(readBearerToken(header)).toBe('a.b.c');
    },
  );

  it.each([
    undefined,
    '',
    'Bearer',
    'Bearer ',
    'a.b.c',
    'Basic a.b.c',
    'Bearer a.b.c extra',
    'Bearera.b.c',
  ])('%j: null', (header) => {
    expect(readBearerToken(header)).toBeNull();
  });
});
