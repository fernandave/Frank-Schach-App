import { defineConfig } from 'drizzle-kit';

/** Konfiguration für `npm run db:generate` (erzeugt SQL-Migrationen aus schema.ts). */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
