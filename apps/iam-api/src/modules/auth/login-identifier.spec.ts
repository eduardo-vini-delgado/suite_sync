import { loginIdentifier } from './login-identifier.js';

const of = (body: unknown) => loginIdentifier({ ip: '127.0.0.1', body });

describe('loginIdentifier', () => {
  it.each(['maria', 'MARIA', '  Maria  ', 'mariA'])('canoniza %j', (value) => {
    expect(of({ identifier: value })).toBe('maria');
  });

  it('une variantes que viram a mesma maiúscula', () => {
    expect(of({ identifier: 'mariſa' })).toBe('marisa');
  });

  it.each([
    undefined,
    null,
    'texto',
    {},
    { identifier: 1 },
    { identifier: '   ' },
    { identifier: 'a'.repeat(255) },
  ])('ignora entrada inválida %#', (body) => {
    expect(of(body)).toBeUndefined();
  });
});
