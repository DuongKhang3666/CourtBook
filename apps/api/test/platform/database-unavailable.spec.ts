import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { setTimeout as sleep } from 'node:timers/promises';
import type { App } from 'supertest/types';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { cookieHeader, createTestApp, testClient } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

describe('a database that cannot take the request', () => {
  let container: StartedPostgreSqlContainer;
  let app: INestApplication<App>;
  let cookie: string;
  let stopped = false;

  beforeAll(async () => {
    container = await startPostgres();
    app = await createTestApp(container.getConnectionUri());
    const registered = await testClient(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'a@example.com',
        password: 'mat-khau-dai-123',
        fullName: 'Người Thử',
        phone: '0900000000',
        role: 'CUSTOMER',
      })
      .expect(201);
    cookie = cookieHeader(registered);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (!stopped) await container?.stop();
  });

  // A public route, and one where AuthGuard is the first to query
  const paths = ['/api/v1/venues', '/api/v1/auth/me'];

  const expectUnavailable = async () => {
    const responses = await Promise.all(
      paths.map((path) => testClient(app).get(path).set('Cookie', cookie)),
    );
    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Hệ thống đang tạm gián đoạn. Vui lòng thử lại sau.',
        details: {},
        requestId: response.headers['x-request-id'],
      });
    }
  };

  it('answers 503 when every connection of the pool is busy', async () => {
    const prisma = app.get(PrismaService);
    // 10 is the pool size of the driver. A Prisma query only starts once it is awaited.
    const busy = Promise.all(
      Array.from({ length: 10 }, async () => prisma.$queryRaw`SELECT pg_sleep(8)::text`),
    );
    await sleep(500);

    await expectUnavailable();
    await busy;
  }, 30_000);

  // Keep this test last: it stops the database
  it('answers 503 when the database is gone', async () => {
    await container.stop();
    stopped = true;

    await expectUnavailable();
  }, 30_000);
});
