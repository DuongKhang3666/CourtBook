import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

// Keep in sync with docker-compose.yml
const POSTGRES_IMAGE = 'postgres:19-alpine';
const apiRoot = resolve(__dirname, '../..');

/**
 * Starts a throwaway PostgreSQL on a random port and applies all migrations.
 * The caller stops it with `container.stop()`. The first run also downloads the image.
 */
export async function startPostgres(): Promise<StartedPostgreSqlContainer> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();

  if (existsSync(resolve(apiRoot, 'prisma/migrations'))) {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
      stdio: 'pipe',
    });
  }
  return container;
}
