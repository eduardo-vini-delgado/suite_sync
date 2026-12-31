import { generateKeyPairSync } from 'node:crypto';
import { validateEnv } from './env.schema.js';

const b64 = (pem: string | Buffer) => Buffer.from(pem).toString('base64');
const ed = generateKeyPairSync('ed25519');
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const edPem = ed.privateKey.export({ type: 'pkcs8', format: 'pem' });

const base = {
  DATABASE_URL: 'postgres://u:p@localhost/db',
  DATABASE_MIGRATION_URL: 'postgres://u:p@localhost/db',
  REDIS_URL: 'redis://:s@localhost:6379',
  JWT_KEY_ID: 'kid-1',
  JWT_PRIVATE_KEY: b64(edPem),
};

const messageOf = (config: Record<string, unknown>) => {
  try {
    validateEnv(config);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('envSchema (sessão)', () => {
  it('aplica os defaults', () => {
    expect(validateEnv(base)).toMatchObject({
      REFRESH_TOKEN_TTL_SEC: 604_800,
      REFRESH_REUSE_GRACE_SEC: 10,
      REFRESH_COOKIE_NAME: 'suite_sync_rt',
      REFRESH_COOKIE_SAMESITE: 'strict',
      COOKIE_SECURE: true,
    });
  });

  it.each([
    ['REFRESH_TOKEN_TTL_SEC', '0'],
    ['REFRESH_TOKEN_TTL_SEC', '2592001'],
    ['REFRESH_REUSE_GRACE_SEC', '-1'],
    ['REFRESH_REUSE_GRACE_SEC', '61'],
    ['REFRESH_COOKIE_NAME', 'com;ponto'],
    ['REFRESH_COOKIE_NAME', 'a'.repeat(65)],
    ['REFRESH_COOKIE_SAMESITE', 'none'],
    ['COOKIE_SECURE', 'talvez'],
  ])('rejeita %s=%s', (key, value) => {
    expect(messageOf({ ...base, [key]: value })).toContain(key);
  });

  it('aceita os limites', () => {
    expect(
      validateEnv({
        ...base,
        REFRESH_TOKEN_TTL_SEC: '2592000',
        REFRESH_REUSE_GRACE_SEC: '0',
      }),
    ).toMatchObject({
      REFRESH_TOKEN_TTL_SEC: 2_592_000,
      REFRESH_REUSE_GRACE_SEC: 0,
    });
  });

  it('lê COOKIE_SECURE="false" como false', () => {
    expect(validateEnv({ ...base, COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(
      false,
    );
  });

  it('recusa COOKIE_SECURE=false em production', () => {
    expect(
      messageOf({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' }),
    ).toContain('COOKIE_SECURE');
  });
});

describe('envSchema (JWT)', () => {
  it('aplica os defaults', () => {
    expect(validateEnv(base)).toMatchObject({
      JWT_ISSUER: 'suite-sync-iam',
      JWT_AUDIENCE: 'suite-sync-api',
      JWT_ACCESS_TTL_SEC: 900,
      JWT_PRE_AUTH_TTL_SEC: 300,
    });
  });

  it.each(['JWT_KEY_ID', 'JWT_PRIVATE_KEY'])('exige %s', (key) => {
    expect(messageOf({ ...base, [key]: undefined })).toContain(key);
  });

  it('rejeita base64 inválido', () => {
    expect(messageOf({ ...base, JWT_PRIVATE_KEY: 'não é chave' })).toContain(
      'JWT_PRIVATE_KEY inválida',
    );
  });

  it('rejeita chave RSA', () => {
    const pem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' });
    expect(messageOf({ ...base, JWT_PRIVATE_KEY: b64(pem) })).toContain(
      'JWT_PRIVATE_KEY inválida',
    );
  });

  it('rejeita chave pública Ed25519', () => {
    const pem = ed.publicKey.export({ type: 'spki', format: 'pem' });
    expect(messageOf({ ...base, JWT_PRIVATE_KEY: b64(pem) })).toContain(
      'JWT_PRIVATE_KEY inválida',
    );
  });

  it.each(['com espaço', 'a'.repeat(65), ''])('rejeita kid %j', (kid) => {
    expect(messageOf({ ...base, JWT_KEY_ID: kid })).toContain('JWT_KEY_ID');
  });

  it.each(['0', '-1', '3601'])('rejeita TTL %s', (ttl) => {
    expect(messageOf({ ...base, JWT_ACCESS_TTL_SEC: ttl })).toContain(
      'JWT_ACCESS_TTL_SEC',
    );
  });

  it('aceita TTL no teto', () => {
    expect(
      validateEnv({ ...base, JWT_ACCESS_TTL_SEC: '3600' }).JWT_ACCESS_TTL_SEC,
    ).toBe(3600);
  });

  it.each(['0', '-1', '901'])('rejeita TTL do pre-auth %s', (ttl) => {
    expect(messageOf({ ...base, JWT_PRE_AUTH_TTL_SEC: ttl })).toContain(
      'JWT_PRE_AUTH_TTL_SEC',
    );
  });

  it('aceita o TTL do pre-auth no teto', () => {
    expect(
      validateEnv({ ...base, JWT_PRE_AUTH_TTL_SEC: '900' })
        .JWT_PRE_AUTH_TTL_SEC,
    ).toBe(900);
  });

  it('nunca inclui o valor da chave na mensagem', () => {
    const invalid = b64(rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    expect(messageOf({ ...base, JWT_PRIVATE_KEY: invalid })).not.toContain(
      invalid,
    );
  });
});
