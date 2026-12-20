import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile('.env');
} catch {
  // .env é opcional: as variáveis podem vir do ambiente.
}

const url = process.env.DATABASE_MIGRATION_URL;
if (!url) {
  throw new Error('DATABASE_MIGRATION_URL is required to run drizzle-kit');
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/modules/**/*.schema.ts',
  out: './drizzle',
  dbCredentials: { url },
  schemaFilter: ['iam'],
  migrations: { schema: 'iam', table: '__drizzle_migrations' },
});
