import {
  clearRefreshCookie,
  readCookie,
  type RefreshCookieOptions,
  serializeRefreshCookie,
} from './refresh-cookie.js';

const options: RefreshCookieOptions = {
  name: 'suite_sync_rt',
  sameSite: 'strict',
  secure: true,
};

describe('refresh cookie', () => {
  it('monta o cookie com os atributos exatos', () => {
    expect(serializeRefreshCookie(options, 'token', 604800)).toBe(
      'suite_sync_rt=token; Max-Age=604800; Path=/auth; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it('omite Secure e aceita lax', () => {
    expect(
      serializeRefreshCookie(
        { ...options, secure: false, sameSite: 'lax' },
        'token',
        10,
      ),
    ).toBe(
      'suite_sync_rt=token; Max-Age=10; Path=/auth; HttpOnly; SameSite=Lax',
    );
  });

  it('limpa com Max-Age=0 e os mesmos atributos', () => {
    expect(clearRefreshCookie(options)).toBe(
      'suite_sync_rt=; Max-Age=0; Path=/auth; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it.each([
    ['suite_sync_rt=abc', 'abc'],
    ['a=1; suite_sync_rt=abc; b=2', 'abc'],
    ['suite_sync_rt=primeiro; suite_sync_rt=segundo', 'primeiro'],
    ['x_suite_sync_rt=nao; suite_sync_rt=sim', 'sim'],
    ['x_suite_sync_rt=nao', undefined],
    ['suite_sync_rt_x=nao', undefined],
    ['suite_sync_rt', undefined],
    [';;=;', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('lê %j', (header, expected) => {
    expect(readCookie(header, 'suite_sync_rt')).toBe(expected);
  });
});
