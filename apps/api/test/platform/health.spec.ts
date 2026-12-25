import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp, testEnv } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

describe('API with a real PostgreSQL', () => {
  let container: StartedPostgreSqlContainer;
  let app: INestApplication<App>;
  let databaseStopped = false;

  beforeAll(async () => {
    container = await startPostgres();
    app = await createTestApp(container.getConnectionUri());
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (!databaseStopped) await container?.stop();
  });

  it('reports that the API and the database are up', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.body).toEqual({ status: 'ok', database: 'up' });
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('has a liveness route for the host that shows the address the API sees', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('X-Forwarded-For', '203.0.113.7')
      .expect(200);

    // Trust in the header is off by default, so what the caller wrote is not taken as their address
    expect(response.body).toEqual({
      status: 'ok',
      clientIp: expect.stringContaining('127.0.0.1'),
      forwardedFor: '203.0.113.7',
    });
  });

  it.each(['get', 'head'] as const)(
    'sends a visitor of the bare address (%s) to the web app',
    async (method) => {
      // Nothing the caller sends may decide the target
      const response = await request(app.getHttpServer())
        [method]('/?next=https://evil.example&url=//evil.example')
        .set('Host', 'evil.example')
        .set('X-Forwarded-Host', 'evil.example')
        .expect(302);

      expect(response.headers.location).toBe(testEnv.WEB_ORIGIN);
    },
  );

  it('still answers 404 to other paths outside the API', async () => {
    for (const path of ['/missing', '//evil.example', '/api', '/api/v1']) {
      await request(app.getHttpServer()).get(path).expect(404);
    }
  });

  it('can enable btree_gist, which the booking constraint needs', async () => {
    const prisma = app.get(PrismaService);

    await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS btree_gist');
  });

  it('serves the OpenAPI document', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);

    expect(response.body.paths).toHaveProperty('/api/v1/health');
  });

  it('answers an unknown API route in the common error format', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/missing').expect(404);

    expect(response.body).toEqual({
      code: 'NOT_FOUND',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
  });

  it('answers malformed JSON with 400 in the common error format', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/health')
      .set('Origin', testEnv.WEB_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"broken":')
      .expect(400);

    expect(response.body).toMatchObject({ code: 'BAD_REQUEST', details: {} });
  });

  // Keep this test last: it stops the database
  it('returns 503 without internal details when the database is down', async () => {
    await container.stop();
    databaseStopped = true;

    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(503);

    expect(response.body).toEqual({
      code: 'DATABASE_UNAVAILABLE',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
  }, 30_000);
});
