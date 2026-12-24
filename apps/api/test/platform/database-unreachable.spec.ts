import type { INestApplication } from '@nestjs/common';
import dns from 'node:dns';
import { request as httpRequest } from 'node:http';
import type { App } from 'supertest/types';
import { isDatabaseUnavailable } from '../../src/common/prisma/is-database-unavailable';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp, testClient } from '../helpers/app';

// A host name with two addresses, like "localhost" (IPv6 and IPv4) or a hosted database. When
// both refuse, Node reports one AggregateError, which the Prisma adapter does not recognise.
const HOST = 'two-addresses.test';
const realLookup = dns.lookup;

describe('a database host with several addresses, none of them answering', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    jest.spyOn(dns, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => {
      if (host !== HOST) return (realLookup as (...args: unknown[]) => void)(host, ...rest);
      const done = rest.at(-1) as (error: null, addresses: dns.LookupAddress[]) => void;
      process.nextTick(done, null, [
        { address: '127.0.0.1', family: 4 },
        { address: '127.0.0.2', family: 4 },
      ]);
    }) as typeof dns.lookup);
    // A database that is not on localhost: the public sample secrets would be refused
    app = await createTestApp(`postgresql://user:pass@${HOST}:1/unused`, {
      env: {
        JWT_ACCESS_SECRET: 'unreachable-spec-access-0123456789abcdef',
        JWT_REFRESH_SECRET: 'unreachable-spec-refresh-0123456789abcde',
      },
    });
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  // Each kind of query reports the failure in its own shape
  it.each<[string, (prisma: PrismaService) => Promise<unknown>]>([
    ['a model query', (prisma) => prisma.user.findMany()],
    ['a raw query', (prisma) => prisma.$queryRaw`SELECT 1`],
    ['a transaction', (prisma) => prisma.$transaction((tx) => tx.user.findMany())],
    ['a batch', (prisma) => prisma.$transaction([prisma.user.findMany()])],
  ])('is recognised in %s', async (_name, query) => {
    const error: unknown = await query(app.get(PrismaService)).then(
      () => 'no error',
      (reason: unknown) => reason,
    );

    expect(error).toMatchObject({ code: 'ECONNREFUSED' });
    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it('answers 503', async () => {
    const response = await testClient(app).get('/api/v1/venues').expect(503);

    expect(response.body).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
  });

  it('does not take the same failure of an outgoing HTTP call for the database', async () => {
    const error: unknown = await new Promise((resolve) => {
      httpRequest({ host: HOST, port: 1 }).on('error', resolve).end();
    });

    expect(error).toMatchObject({ name: 'AggregateError', code: 'ECONNREFUSED' });
    expect(isDatabaseUnavailable(error)).toBe(false);
  });
});
