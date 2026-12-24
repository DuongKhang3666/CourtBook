import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { allWeek, api, createBooking, createVenue, dateIn, signUp, type TestApp } from './helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let a: { id: string; cookie: string };
let b: { id: string; cookie: string };
let customer: { id: string; cookie: string };

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  a = await signUp(app, 'a@example.test', 'OWNER');
  b = await signUp(app, 'b@example.test', 'OWNER');
  customer = await signUp(app, 'customer@example.test', 'CUSTOMER');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const prisma = () => app.get(PrismaService);
const asA = () => api(app, a.cookie);
const asB = () => api(app, b.cookie);

const newVenue = {
  name: 'Sân Cầu Giấy',
  address: '1 Đường Thử',
  district: 'Cầu Giấy',
  city: 'Hà Nội',
  phone: '0900000000',
  openMinute: 360,
  closeMinute: 1320,
};

const create = async (overrides: Partial<Record<string, unknown>> = {}) =>
  (
    await asA()
      .post('owner/venues')
      .send({ ...newVenue, ...overrides })
      .expect(201)
  ).body;

describe('ownership and roles', () => {
  it('answers 404 to another owner, and changes nothing', async () => {
    const venue = await createVenue(app, a.id, { name: 'Of A' });
    const courtId = venue.courts[0]!.id;
    const state = () =>
      prisma().venue.findUniqueOrThrow({
        where: { id: venue.id },
        include: { courts: { include: { priceRules: { orderBy: { dayType: 'asc' } } } } },
      });
    const before = await state();

    const attempts = [
      asB().get(`owner/venues/${venue.id}`),
      asB().patch(`owner/venues/${venue.id}`).send({ name: 'Taken over' }),
      asB().post(`owner/venues/${venue.id}/courts`).send({ name: 'Sân 9', sport: 'BADMINTON' }),
      asB().patch(`owner/courts/${courtId}`).send({ isActive: false }),
      asB().put(`owner/courts/${courtId}/price-rules`).send({ rules: [] }),
    ];
    for (const attempt of attempts) {
      expect((await attempt.expect(404)).body.code).toBe('NOT_FOUND');
    }

    expect(await state()).toEqual(before);
    const list = (await asB().get('owner/venues').expect(200)).body.items;
    expect(list).toEqual([]);
  });

  it('keeps customers out of /owner and /admin', async () => {
    const asCustomer = api(app, customer.cookie);
    await asCustomer.get('owner/venues').expect(403);
    await asCustomer.post('owner/venues').send(newVenue).expect(403);
    await asCustomer.get('admin/venues').expect(403);
    await asA().get('admin/venues').expect(403);
    await api(app).get('owner/venues').expect(401);
  });

  it('rejects an id that is not a uuid', async () => {
    await asA().get('owner/venues/1').expect(400);
  });
});

describe('venues', () => {
  it('creates a pending venue with a slug made from its Vietnamese name', async () => {
    const venue = await create({
      name: 'Đống Đa & Friends!',
      imageUrls: ['https://example.test/1.jpg', 'https://example.test/2.jpg'],
      // Not part of the contract, so the API must ignore them
      status: 'ACTIVE',
      ownerId: b.id,
      slug: 'chosen-by-client',
    });

    expect(venue).toMatchObject({
      slug: 'dong-da-friends',
      status: 'PENDING_APPROVAL',
      rejectionReason: null,
      description: '',
      imageUrls: ['https://example.test/1.jpg', 'https://example.test/2.jpg'],
      courts: [],
    });
    const saved = await prisma().venue.findUniqueOrThrow({ where: { id: venue.id } });
    expect(saved.ownerId).toBe(a.id);
  });

  it('adds a number to a slug that is taken or reserved', async () => {
    expect((await create({ name: 'Trùng Tên' })).slug).toBe('trung-ten');
    expect((await create({ name: 'Trùng tên' })).slug).toBe('trung-ten-2');
    expect((await create({ name: 'Districts' })).slug).toBe('districts-2');
  });

  it('gives different slugs to requests that arrive at once', async () => {
    const venues = await Promise.all(Array.from({ length: 12 }, () => create({ name: 'Đua' })));

    const slugs = venues.map((venue) => venue.slug);
    expect(new Set(slugs).size).toBe(12);
    for (const slug of slugs) expect(slug).toMatch(/^dua(-[0-9a-f]+)?$/);
  });

  it('changes only the sent fields and keeps the slug', async () => {
    const venue = await create({ name: 'Old name', description: 'Kept' });

    const updated = (
      await asA().patch(`owner/venues/${venue.id}`).send({ name: 'New name' }).expect(200)
    ).body;

    expect(updated).toMatchObject({
      name: 'New name',
      slug: 'old-name',
      description: 'Kept',
      openMinute: 360,
    });
  });

  it('replaces the images only when they are sent', async () => {
    const venue = await create({ imageUrls: ['https://example.test/1.jpg'] });
    const patch = async (body: object) =>
      (await asA().patch(`owner/venues/${venue.id}`).send(body).expect(200)).body.imageUrls;

    expect(await patch({ name: 'Other' })).toEqual(['https://example.test/1.jpg']);
    expect(await patch({ imageUrls: ['https://example.test/2.jpg'] })).toEqual([
      'https://example.test/2.jpg',
    ]);
    expect(await patch({ imageUrls: [] })).toEqual([]);
  });

  it.each([
    [{ openMinute: 1320 }, 'openMinute'],
    [{ closeMinute: 360 }, 'closeMinute'],
  ])('compares %o with the saved opening hour', async (change, field) => {
    const venue = await create();

    const response = await asA().patch(`owner/venues/${venue.id}`).send(change).expect(400);

    expect(response.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { fields: [{ path: field }] },
    });
  });

  it.each([
    ['REJECTED', 'PENDING_APPROVAL'],
    ['ACTIVE', 'ACTIVE'],
    ['SUSPENDED', 'SUSPENDED'],
  ] as const)('leaves a %s venue as %s after an edit', async (status, after) => {
    const venue = await createVenue(app, a.id, {
      status,
      rejectionReason: status === 'REJECTED' ? 'Thiếu ảnh' : null,
    });

    const updated = (
      await asA().patch(`owner/venues/${venue.id}`).send({ description: 'Mới' }).expect(200)
    ).body;

    expect(updated).toMatchObject({ status: after, rejectionReason: null });
  });
});

describe('editing a rejected venue', () => {
  const rejected = () =>
    createVenue(app, a.id, { status: 'REJECTED', rejectionReason: 'Thiếu ảnh' });

  // Fields outside the contract are dropped, so such a body is empty too
  it.each([{}, { status: 'ACTIVE' }])('does not resubmit with the body %o', async (body) => {
    const venue = await rejected();

    const updated = (await asA().patch(`owner/venues/${venue.id}`).send(body).expect(200)).body;

    expect(updated).toMatchObject({ status: 'REJECTED', rejectionReason: 'Thiếu ảnh' });
  });

  it('resubmits when a field is saved, even with the same value', async () => {
    const venue = await rejected();

    const updated = (
      await asA().patch(`owner/venues/${venue.id}`).send({ name: venue.name }).expect(200)
    ).body;

    expect(updated).toMatchObject({ status: 'PENDING_APPROVAL', rejectionReason: null });
  });
});

describe('courts and price rules', () => {
  it('adds, renames and switches off a court', async () => {
    const venue = await create({ name: 'Courts' });

    const court = (
      await asA()
        .post(`owner/venues/${venue.id}/courts`)
        .send({ name: 'Sân 1', sport: 'PICKLEBALL' })
        .expect(201)
    ).body;
    expect(court).toMatchObject({ name: 'Sân 1', isActive: true, priceRules: [] });

    const updated = (
      await asA().patch(`owner/courts/${court.id}`).send({ isActive: false }).expect(200)
    ).body;
    expect(updated).toMatchObject({ name: 'Sân 1', sport: 'PICKLEBALL', isActive: false });

    const detail = (await asA().get(`owner/venues/${venue.id}`).expect(200)).body;
    expect(detail.courts).toEqual([updated]);
  });

  const rule = (startMinute: number, endMinute: number, pricePerHour = 100_000) => ({
    dayType: 'WEEKDAY',
    startMinute,
    endMinute,
    pricePerHour,
  });

  it.each([
    ['overlapping rules', [rule(360, 720), rule(690, 900)]],
    ['the same rule twice', [rule(360, 720), rule(360, 720)]],
    ['an odd price', [rule(360, 720, 100_001)]],
    ['a price of 0', [rule(360, 720, 0)]],
    ['a negative price', [rule(360, 720, -2)]],
    ['a price with decimals', [rule(360, 720, 1000.5)]],
    ['a time off the half hour', [rule(375, 720)]],
    ['an empty range', [rule(720, 720)]],
  ])('refuses %s and keeps the old rules', async (_case, rules) => {
    const venue = await createVenue(app, a.id);
    const courtId = venue.courts[0]!.id;

    const response = await asA()
      .put(`owner/courts/${courtId}/price-rules`)
      .send({ rules })
      .expect(400);

    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(await prisma().priceRule.count({ where: { courtId } })).toBe(2);
  });

  it('replaces all rules, sorted, and accepts rules that touch', async () => {
    const venue = await createVenue(app, a.id);
    const courtId = venue.courts[0]!.id;
    const rules = [
      { ...rule(1020, 1320, 120_000) },
      { ...rule(360, 1320), dayType: 'WEEKEND' },
      rule(360, 1020, 80_000),
    ];

    const court = (
      await asA().put(`owner/courts/${courtId}/price-rules`).send({ rules }).expect(200)
    ).body;

    expect(court.priceRules).toEqual([rules[2], rules[0], rules[1]]);
    expect(await prisma().priceRule.count({ where: { courtId } })).toBe(3);
  });

  it('survives two saves at the same time', async () => {
    const venue = await createVenue(app, a.id);
    const url = `owner/courts/${venue.courts[0]!.id}/price-rules`;

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        asA()
          .put(url)
          .send({ rules: allWeek(360, 1320, 100_000 + index * 2) }),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
    expect(await prisma().priceRule.count({ where: { courtId: venue.courts[0]!.id } })).toBe(2);
  });

  it('does not change the amounts of existing bookings', async () => {
    const venue = await createVenue(app, a.id);
    const courtId = venue.courts[0]!.id;
    const booking = await createBooking(
      app,
      { courtId, userId: customer.id },
      dateIn(1),
      1020,
      1080,
    );

    await asA()
      .put(`owner/courts/${courtId}/price-rules`)
      .send({ rules: allWeek(1020, 1260, 500_000) })
      .expect(200);
    await asA().put(`owner/courts/${courtId}/price-rules`).send({ rules: [] }).expect(200);

    expect(await prisma().booking.findUniqueOrThrow({ where: { id: booking.id } })).toEqual(
      booking,
    );
  });
});
