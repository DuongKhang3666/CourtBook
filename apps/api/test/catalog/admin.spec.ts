import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PrismaClient } from '../../src/generated/prisma/client';
import { AdminVenuesService } from '../../src/modules/admin/admin-venues.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { api, createVenue, signUp, type TestApp } from './helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let owner: { id: string; cookie: string };
let admin: { id: string; cookie: string };

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  admin = await signUp(app, 'admin@example.test', 'ADMIN');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const asAdmin = () => api(app, admin.cookie);
const pending = () => createVenue(app, owner.id, { status: 'PENDING_APPROVAL' });
const saved = (id: string) => app.get(PrismaService).venue.findUniqueOrThrow({ where: { id } });

it('lists venues by status with the owner contact, but no password hash', async () => {
  const venue = await pending();
  await createVenue(app, owner.id);

  const body = (await asAdmin().get('admin/venues?status=PENDING_APPROVAL').expect(200)).body;

  expect(body).toMatchObject({ total: 1, page: 1, limit: 20 });
  expect(body.items[0]).toMatchObject({
    id: venue.id,
    owner: { id: owner.id, email: 'owner@example.test' },
    courts: [{ name: 'Sân 1' }],
  });
  expect(JSON.stringify(body)).not.toMatch(/password|argon2/i);
  expect((await asAdmin().get('admin/venues?limit=1&page=2').expect(200)).body).toMatchObject({
    total: 2,
    items: [{ status: 'ACTIVE' }],
  });
});

describe('what the admin checks', () => {
  const rule = (dayType: 'WEEKDAY' | 'WEEKEND', startMinute: number, pricePerHour: number) => ({
    dayType,
    startMinute,
    endMinute: startMinute + 120,
    pricePerHour,
  });
  const submitted = () =>
    createVenue(app, owner.id, {
      status: 'PENDING_APPROVAL',
      description: 'Dòng một\nDòng hai',
      courts: [
        {
          name: 'Sân 10',
          rules: [
            rule('WEEKEND', 1020, 200_000),
            rule('WEEKDAY', 1140, 120_000),
            rule('WEEKDAY', 1020, 80_000),
          ],
        },
        { name: 'Sân 2', sport: 'PICKLEBALL', isActive: false, rules: [] },
      ],
    });
  const expected = (venue: Awaited<ReturnType<typeof submitted>>) => {
    const idOf = (name: string) => venue.courts.find((court) => court.name === name)!.id;
    return {
      description: 'Dòng một\nDòng hai',
      // By number, and the rules by day type then time. A switched off court is listed too
      courts: [
        { id: idOf('Sân 2'), name: 'Sân 2', sport: 'PICKLEBALL', isActive: false, priceRules: [] },
        {
          id: idOf('Sân 10'),
          name: 'Sân 10',
          sport: 'BADMINTON',
          isActive: true,
          priceRules: [
            rule('WEEKDAY', 1020, 80_000),
            rule('WEEKDAY', 1140, 120_000),
            rule('WEEKEND', 1020, 200_000),
          ],
        },
      ],
    };
  };

  it('has the description, every court and its prices, in the list and alone', async () => {
    const venue = await submitted();

    const detail = (await asAdmin().get(`admin/venues/${venue.id}`).expect(200)).body;
    const list = (await asAdmin().get('admin/venues?limit=50').expect(200)).body;

    expect(detail).toMatchObject({ id: venue.id, owner: { id: owner.id }, ...expected(venue) });
    expect(list.items.find((item: { id: string }) => item.id === venue.id)).toEqual(detail);
  });

  it.each([
    ['approve', {}],
    ['reject', { reason: 'Thiếu ảnh' }],
  ])('answers %s with the same data', async (action, body) => {
    const venue = await submitted();

    const decided = (
      await asAdmin().post(`admin/venues/${venue.id}/${action}`).send(body).expect(200)
    ).body;

    expect(decided).toMatchObject(expected(venue));
  });

  it('opens a venue in any status, and only for admins', async () => {
    const venue = await createVenue(app, owner.id, { status: 'SUSPENDED' });
    const url = `admin/venues/${venue.id}`;

    await asAdmin().get(url).expect(200);
    await api(app, owner.cookie).get(url).expect(403);
    await api(app).get(url).expect(401);
    await asAdmin().get('admin/venues/1').expect(400);
    const missing = await asAdmin()
      .get('admin/venues/00000000-0000-4000-8000-000000000000')
      .expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it('runs the same number of queries for 2 venues as for 12', async () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: container.getConnectionUri() }),
      log: [{ emit: 'event', level: 'query' }],
    });
    let queries = 0;
    client.$on('query', () => queries++);
    const service = new AdminVenuesService(client as unknown as PrismaService);
    const count = async () => {
      queries = 0;
      await service.list({ page: 1, limit: 50 });
      return queries;
    };

    try {
      await submitted();
      await submitted();
      const small = await count();
      for (let index = 0; index < 10; index++) await submitted();

      expect(await count()).toBe(small);
      // Venues, owners, images, courts, price rules and the total
      expect(small).toBeLessThanOrEqual(6);
    } finally {
      await client.$disconnect();
    }
  });
});

it('approves a pending venue, which visitors then see', async () => {
  const venue = await pending();
  await api(app).get(`venues/${venue.slug}`).expect(404);

  const body = (await asAdmin().post(`admin/venues/${venue.id}/approve`).expect(200)).body;

  expect(body.status).toBe('ACTIVE');
  await api(app).get(`venues/${venue.slug}`).expect(200);
});

it('needs a reason to reject, and shows it to the owner until the next edit', async () => {
  const venue = await pending();
  await asAdmin().post(`admin/venues/${venue.id}/reject`).send({ reason: '  ' }).expect(400);

  await asAdmin().post(`admin/venues/${venue.id}/reject`).send({ reason: 'Thiếu ảnh' }).expect(200);
  const asOwner = api(app, owner.cookie);
  const rejected = (await asOwner.get(`owner/venues/${venue.id}`).expect(200)).body;
  expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Thiếu ảnh' });

  await asOwner.patch(`owner/venues/${venue.id}`).send({ description: 'Đã sửa' }).expect(200);
  expect(await saved(venue.id)).toMatchObject({
    status: 'PENDING_APPROVAL',
    rejectionReason: null,
  });
});

it.each(['ACTIVE', 'REJECTED', 'SUSPENDED'] as const)(
  'refuses to decide on a %s venue',
  async (status) => {
    const venue = await createVenue(app, owner.id, {
      status,
      rejectionReason: status === 'REJECTED' ? 'Lý do cũ' : null,
    });
    const before = await saved(venue.id);

    for (const attempt of [
      asAdmin().post(`admin/venues/${venue.id}/approve`),
      asAdmin().post(`admin/venues/${venue.id}/reject`).send({ reason: 'Lý do mới' }),
    ]) {
      expect((await attempt.expect(409)).body.code).toBe('INVALID_STATUS');
    }
    expect(await saved(venue.id)).toEqual(before);
  },
);

it('answers 404 for a venue that does not exist', async () => {
  await asAdmin().post('admin/venues/00000000-0000-4000-8000-000000000000/approve').expect(404);
});

it('lets only one of many simultaneous decisions win', async () => {
  const venue = await pending();
  const url = `admin/venues/${venue.id}`;

  const responses = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      index % 2
        ? asAdmin().post(`${url}/approve`)
        : asAdmin()
            .post(`${url}/reject`)
            .send({ reason: `Lý do ${index}` }),
    ),
  );

  const winners = responses.filter((response) => response.status === 200);
  expect(winners).toHaveLength(1);
  expect(responses.filter((response) => response.status === 409)).toHaveLength(9);
  expect((await saved(venue.id)).status).toBe(winners[0]!.body.status);
});

it('ends in a valid status when the owner edits while the admin decides', async () => {
  for (let round = 0; round < 5; round++) {
    const venue = await pending();

    const [edit, decision] = await Promise.all([
      api(app, owner.cookie).patch(`owner/venues/${venue.id}`).send({ description: 'Sửa' }),
      asAdmin().post(`admin/venues/${venue.id}/reject`).send({ reason: 'Thiếu ảnh' }),
    ]);

    expect([edit.status, decision.status]).toEqual([200, 200]);
    // Either the edit came first and the venue stays rejected, or it resubmitted the venue
    const { status, rejectionReason, description } = await saved(venue.id);
    expect(description).toBe('Sửa');
    expect([
      ['REJECTED', 'Thiếu ảnh'],
      ['PENDING_APPROVAL', null],
    ]).toContainEqual([status, rejectionReason]);
  }
});

it('documents every catalog endpoint in Swagger', async () => {
  const { paths } = (await api(app).get('docs-json').expect(200)).body;
  const documented = Object.entries(paths as Record<string, Record<string, unknown>>)
    .filter(([path]) => /venues|courts/.test(path))
    .flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method} ${path}`));

  // Other modules add routes under /venues and /courts too. route-access.spec.ts checks every route.
  expect(documented).toEqual(
    expect.arrayContaining([
      'get /api/v1/venues',
      'get /api/v1/venues/districts',
      'get /api/v1/venues/{slug}',
      'get /api/v1/owner/venues',
      'post /api/v1/owner/venues',
      'get /api/v1/owner/venues/{id}',
      'patch /api/v1/owner/venues/{id}',
      'post /api/v1/owner/venues/{id}/courts',
      'patch /api/v1/owner/courts/{id}',
      'put /api/v1/owner/courts/{id}/price-rules',
      'get /api/v1/admin/venues',
      'get /api/v1/admin/venues/{id}',
      'post /api/v1/admin/venues/{id}/approve',
      'post /api/v1/admin/venues/{id}/reject',
    ]),
  );
});
