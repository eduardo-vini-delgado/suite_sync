/** Ambiente dos e2e: nada aqui precisa estar no ar. Chamar antes de importar o AppModule. */
export function setE2eEnv(overrides: Record<string, string> = {}) {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/test',
    DATABASE_MIGRATION_URL: 'postgres://owner:pass@localhost:5432/test',
    REDIS_URL: 'redis://:senha@127.0.0.1:1',
    TRUST_PROXY: '',
    RATE_LIMIT_GLOBAL_MAX: '1000',
    RATE_LIMIT_STRICT_IP_MAX: '1000',
    RATE_LIMIT_STRICT_ACCOUNT_MAX: '1000',
    // Fixas: os valores do .env local não podem mudar o resultado dos testes.
    RATE_LIMIT_GLOBAL_WINDOW_SEC: '60',
    RATE_LIMIT_STRICT_IP_WINDOW_SEC: '60',
    RATE_LIMIT_STRICT_ACCOUNT_WINDOW_SEC: '900',
    ...overrides,
  });
}
