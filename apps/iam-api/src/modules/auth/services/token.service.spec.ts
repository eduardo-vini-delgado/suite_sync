import { generateKeyPairSync } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  SignJWT,
  base64url,
  createLocalJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
} from 'jose';
import type { Env } from '../../../config/env.schema.js';
import { TokenService } from './token.service.js';

const TTL = 900;
const pemOf = (key: ReturnType<typeof generateKeyPairSync>['privateKey']) =>
  key.export({ type: 'pkcs8', format: 'pem' });
const pair = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');

const values: Record<string, unknown> = {
  JWT_ISSUER: 'iss-test',
  JWT_AUDIENCE: 'aud-test',
  JWT_ACCESS_TTL_SEC: TTL,
  JWT_PRE_AUTH_TTL_SEC: 300,
  JWT_KEY_ID: 'kid-test',
  JWT_PRIVATE_KEY: Buffer.from(pemOf(pair.privateKey)).toString('base64'),
};
const config = { get: (key: string) => values[key] } as unknown as ConfigService<Env, true>;
const user = { id: 'user-1', username: 'MARIA' };

describe('TokenService', () => {
  let tokens: TokenService;

  beforeAll(async () => {
    tokens = new TokenService(config);
    await tokens.onModuleInit();
  });

  afterEach(() => vi.useRealTimers());

  const sign = (
    key: typeof other.privateKey,
    header: Record<string, unknown>,
    claims: { iss?: string; aud?: string } = {},
    payload: Record<string, string> = {
      username: 'MARIA',
      sid: 'sid-1',
      branchId: 'branch-1',
    },
  ) =>
    new SignJWT(payload)
      .setProtectedHeader({ alg: 'EdDSA', kid: 'kid-test', typ: 'at+jwt', ...header })
      .setSubject('user-1')
      .setIssuer(claims.iss ?? 'iss-test')
      .setAudience(claims.aud ?? 'aud-test')
      .setIssuedAt()
      .setExpirationTime('15m')
      .setJti('11111111-1111-4111-8111-111111111111')
      .sign(key);

  it('assina com cabeçalho EdDSA, kid e typ at+jwt', async () => {
    const { accessToken, tokenType, expiresIn } = await tokens.issueAccessToken(user, 'sid-1', 'branch-1');

    expect(accessToken.split('.')).toHaveLength(3);
    expect(decodeProtectedHeader(accessToken)).toEqual({
      alg: 'EdDSA',
      kid: 'kid-test',
      typ: 'at+jwt',
    });
    expect(tokenType).toBe('Bearer');
    expect(expiresIn).toBe(TTL);
  });

  it('é verificável só com o JWKS público', async () => {
    const { accessToken } = await tokens.issueAccessToken(user, 'sid-1', 'branch-1');
    const jwks = createLocalJWKSet(tokens.getJwks());

    const { payload } = await jwtVerify(accessToken, jwks, {
      issuer: 'iss-test',
      audience: 'aud-test',
    });
    expect(payload.sub).toBe('user-1');
  });

  it('traz as claims esperadas e nenhuma indevida', async () => {
    const { accessToken } = await tokens.issueAccessToken(user, 'sid-1', 'branch-1');
    const claims = decodeJwt(accessToken);

    expect(claims).toMatchObject({
      sub: 'user-1',
      iss: 'iss-test',
      aud: 'aud-test',
      username: 'MARIA',
      sid: 'sid-1',
      branchId: 'branch-1',
    });
    expect(claims.jti).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(typeof claims.iat).toBe('number');
    expect(claims.exp! - claims.iat!).toBe(TTL);
    for (const key of ['mustChangePassword', 'tenantId']) {
      expect(claims).not.toHaveProperty(key);
    }
  });

  it('gera jti diferente a cada token', async () => {
    const a = decodeJwt((await tokens.issueAccessToken(user, 'sid-1', 'branch-1')).accessToken);
    const b = decodeJwt((await tokens.issueAccessToken(user, 'sid-1', 'branch-1')).accessToken);
    expect(a.jti).not.toBe(b.jti);
  });

  it('expira após o TTL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { accessToken } = await tokens.issueAccessToken(user, 'sid-1', 'branch-1');

    vi.advanceTimersByTime((TTL - 1) * 1000);
    await expect(tokens.verifyAccessToken(accessToken)).resolves.toMatchObject({
      sub: 'user-1',
    });

    vi.advanceTimersByTime(2 * 1000);
    await expect(tokens.verifyAccessToken(accessToken)).rejects.toMatchObject({
      code: 'ERR_JWT_EXPIRED',
    });
  });

  it('rejeita iss e aud diferentes', async () => {
    await expect(
      tokens.verifyAccessToken(await sign(pair.privateKey, {}, { iss: 'x' })),
    ).rejects.toThrow();
    await expect(
      tokens.verifyAccessToken(await sign(pair.privateKey, {}, { aud: 'x' })),
    ).rejects.toThrow();
  });

  it('rejeita alg none e chave diferente com o mesmo kid', async () => {
    const header = base64url.encode(JSON.stringify({ alg: 'none', typ: 'at+jwt' }));
    const body = base64url.encode(JSON.stringify({ sub: 'user-1', username: 'MARIA' }));
    await expect(tokens.verifyAccessToken(`${header}.${body}.`)).rejects.toThrow();
    await expect(
      tokens.verifyAccessToken(await sign(other.privateKey, {})),
    ).rejects.toThrow();
  });

  it('rejeita typ diferente de at+jwt', async () => {
    await expect(
      tokens.verifyAccessToken(await sign(pair.privateKey, { typ: 'JWT' })),
    ).rejects.toThrow();
  });

  it.each(['sid', 'branchId'])('exige a claim %s', async (claim) => {
    const payload: Record<string, string> = {
      username: 'MARIA',
      sid: 'sid-1',
      branchId: 'branch-1',
    };
    delete payload[claim];

    await expect(
      tokens.verifyAccessToken(await sign(pair.privateKey, {}, {}, payload)),
    ).rejects.toMatchObject({ claim });
  });

  describe('pre-auth', () => {
    const preAuth = { typ: 'pre-auth+jwt' };
    const audience = { aud: 'aud-test:pre-auth' };

    it('assina com typ e aud próprios, sem sid nem branchId', async () => {
      const { preAuthToken, tokenType, expiresIn } =
        await tokens.issuePreAuthToken('user-1');
      const claims = decodeJwt(preAuthToken);

      expect(decodeProtectedHeader(preAuthToken)).toEqual({
        alg: 'EdDSA',
        kid: 'kid-test',
        typ: 'pre-auth+jwt',
      });
      expect(Object.keys(claims).sort()).toEqual(
        ['aud', 'exp', 'iat', 'iss', 'jti', 'sub'],
      );
      expect(claims).toMatchObject({
        sub: 'user-1',
        iss: 'iss-test',
        aud: 'aud-test:pre-auth',
      });
      expect(claims.exp! - claims.iat!).toBe(300);
      expect(tokenType).toBe('Bearer');
      expect(expiresIn).toBe(300);
      await expect(
        tokens.verifyPreAuthToken(preAuthToken),
      ).resolves.toMatchObject({ sub: 'user-1', jti: claims.jti });
    });

    it('um token nunca vale no lugar do outro', async () => {
      const { preAuthToken } = await tokens.issuePreAuthToken('user-1');
      const { accessToken } = await tokens.issueAccessToken(user, 'sid-1', 'branch-1');

      await expect(tokens.verifyAccessToken(preAuthToken)).rejects.toThrow();
      await expect(tokens.verifyPreAuthToken(accessToken)).rejects.toThrow();
    });

    // Com todas as claims presentes, para só o typ ou o aud reprovar.
    it('confere o typ e o aud isoladamente nos dois verify', async () => {
      await expect(
        tokens.verifyPreAuthToken(await sign(pair.privateKey, preAuth, audience)),
      ).resolves.toMatchObject({ sub: 'user-1' });
      await expect(
        tokens.verifyPreAuthToken(await sign(pair.privateKey, {}, audience)),
      ).rejects.toMatchObject({ claim: 'typ' });
      await expect(
        tokens.verifyPreAuthToken(await sign(pair.privateKey, preAuth)),
      ).rejects.toMatchObject({ claim: 'aud' });
      await expect(
        tokens.verifyAccessToken(await sign(pair.privateKey, preAuth)),
      ).rejects.toMatchObject({ claim: 'typ' });
      await expect(
        tokens.verifyAccessToken(await sign(pair.privateKey, {}, audience)),
      ).rejects.toMatchObject({ claim: 'aud' });
    });
  });

  it('publica uma chave pública sem d', () => {
    const { keys } = tokens.getJwks();

    expect(keys).toHaveLength(1);
    expect(Object.keys(keys[0]).sort()).toEqual(
      ['alg', 'crv', 'kid', 'kty', 'use', 'x'],
    );
    expect(keys[0]).toMatchObject({
      kty: 'OKP',
      crv: 'Ed25519',
      kid: 'kid-test',
      alg: 'EdDSA',
      use: 'sig',
    });
  });
});
