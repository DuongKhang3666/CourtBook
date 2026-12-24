import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not read .env by itself. Variables that are already set win over the file.
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Empty fallback: "prisma generate" must work without a database (CI, fresh clone)
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
