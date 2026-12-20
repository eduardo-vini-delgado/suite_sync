import { defineConfig } from 'vitest/config';

// Testes contra o PostgreSQL real: exigem `pnpm db:up` e `pnpm db:migrate`.
try {
  process.loadEnvFile('.env');
} catch {
  // .env é opcional: as variáveis podem vir do ambiente.
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.int-spec.ts'],
  },
});
