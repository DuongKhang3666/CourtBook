import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { startPostgres } from '../../test/helpers/postgres';

describe('migrations', () => {
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    container = await startPostgres();
  }, 180_000);

  afterAll(() => container?.stop());

  it('produce exactly the tables described in schema.prisma', () => {
    // --exit-code makes Prisma fail when it finds a difference, and execSync throws on failure
    execSync(
      'pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code',
      {
        cwd: resolve(__dirname, '../..'),
        env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
        stdio: 'pipe',
      },
    );
  }, 60_000);
});
