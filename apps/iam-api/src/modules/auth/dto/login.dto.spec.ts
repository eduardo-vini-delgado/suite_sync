import { loginSchema } from './login.dto.js';

const valid = { identifier: 'maria', password: 'senha' };

describe('loginSchema', () => {
  it.each(['maria', 'maria@hotel.com'])(
    'aceita identifier %s',
    (identifier) => {
      expect(loginSchema.parse({ ...valid, identifier })).toEqual({
        ...valid,
        identifier,
      });
    },
  );

  it('remove espaços do identificador e preserva os da senha', () => {
    expect(
      loginSchema.parse({ identifier: '  maria ', password: ' s ' }),
    ).toEqual({ identifier: 'maria', password: ' s ' });
  });

  it.each([
    ['identifier', undefined],
    ['identifier', ''],
    ['identifier', '   '],
    ['identifier', 1],
    ['identifier', 'a'.repeat(255)],
    ['password', undefined],
    ['password', ''],
    ['password', 1],
    ['password', 'a'.repeat(129)],
  ])('rejeita %s = %j', (field, value) => {
    expect(loginSchema.safeParse({ ...valid, [field]: value }).success).toBe(
      false,
    );
  });

  it('descarta campos extras', () => {
    expect(loginSchema.parse({ ...valid, isAdmin: true })).toEqual(valid);
  });
});
