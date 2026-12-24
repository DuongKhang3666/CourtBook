import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// A server whose sessions are not in UTC: without the fix, adapter-pg stores times 7 hours early.
// Reading them back through Prisma hides it, so everything here is checked with plain SQL in psql.
describe('a database set to Asia/Ho_Chi_Minh', () => {
  let container: StartedPostgreSqlContainer;

  async function psql(sql: string): Promise<string> {
    const user = container.getUsername();
    const database = container.getDatabase();
    const result = await container.exec(['psql', '-U', user, '-d', database, '-tAc', sql]);
    expect(result.exitCode).toBe(0);
    return result.output.trim();
  }

  beforeAll(async () => {
    container = await startPostgres();
    await psql(`ALTER DATABASE "${container.getDatabase()}" SET timezone TO 'Asia/Ho_Chi_Minh'`);
  }, 180_000);

  afterAll(() => container?.stop());

  async function withApp(url: string, work: (prisma: PrismaService) => Promise<void>) {
    const app: INestApplication = await createTestApp(url);
    try {
      await work(app.get(PrismaService));
    } finally {
      await app.close();
    }
  }

  it('gets the real moment from the API', async () => {
    const moment = new Date('2026-01-15T10:00:00Z');

    await withApp(container.getConnectionUri(), async (prisma) => {
      await prisma.user.create({
        data: {
          email: 'a@example.com',
          passwordHash: 'x',
          fullName: 'A',
          phone: '0900000000',
          role: 'CUSTOMER',
          createdAt: moment,
        },
      });
    });

    const stored = await psql(
      `SELECT extract(epoch FROM created_at)::bigint FROM users WHERE email = 'a@example.com'`,
    );
    expect(Number(stored)).toBe(moment.getTime() / 1000);
  });

  it('keeps other options given in DATABASE_URL', async () => {
    const url = `${container.getConnectionUri()}?options=-c%20statement_timeout%3D7000`;

    await withApp(url, async (prisma) => {
      const [row] = await prisma.$queryRaw<{ zone: string; timeout: string }[]>`
        SELECT current_setting('TimeZone') AS zone,
               current_setting('statement_timeout') AS timeout`;
      expect(row).toEqual({ zone: 'UTC', timeout: '7s' });
    });
  });

  it('gets the real moments from the seed', async () => {
    execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed/main.ts'], {
      cwd: resolve(__dirname, '../..'),
      env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
      stdio: 'pipe',
    });

    // Shifted by 7 hours, many bookings would start before their venue opens
    const [total, outside] = (
      await psql(`
        SELECT count(*), count(*) FILTER (WHERE minute < open_minute OR minute >= close_minute)
        FROM (
          SELECT v.open_minute, v.close_minute,
                 extract(hour FROM local) * 60 + extract(minute FROM local) AS minute
          FROM bookings b
          JOIN courts c ON c.id = b.court_id
          JOIN venues v ON v.id = c.venue_id,
          LATERAL (SELECT b.start_at AT TIME ZONE 'Asia/Ho_Chi_Minh' AS local) t
        ) x`)
    ).split('|');

    expect(Number(total)).toBeGreaterThan(0);
    expect(Number(outside)).toBe(0);
  }, 120_000);
});
