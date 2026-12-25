import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// Who may do what under /owner and /admin, with real data: a guest, a customer, the owner of the
// venue, another owner and an admin. route-access.spec.ts asks the same without data, so it cannot
// see whether an owner gets into the venue of somebody else.
//
// The routes come from the application itself. A new one without a line in the table fails.

jest.setTimeout(120_000);

type RouterLayer = { route?: { path: string; methods: Record<string, boolean> } };
type Role = 'guest' | 'customer' | 'owner' | 'otherOwner' | 'admin';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let cookies: Record<Role, string>;
let ids: Record<Exclude<Role, 'guest'>, string>;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  await app.listen(0);
  prisma = app.get(PrismaService);
  const customer = await signUp(app, 'customer@example.test', 'CUSTOMER');
  const owner = await signUp(app, 'owner@example.test', 'OWNER');
  const otherOwner = await signUp(app, 'other-owner@example.test', 'OWNER');
  const admin = await signUp(app, 'admin@example.test', 'ADMIN');
  cookies = {
    guest: '',
    customer: customer.cookie,
    owner: owner.cookie,
    otherOwner: otherOwner.cookie,
    admin: admin.cookie,
  };
  ids = { customer: customer.id, owner: owner.id, otherOwner: otherOwner.id, admin: admin.id };
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Texts that nobody but the owner and an admin may ever see. */
const SECRETS = {
  name: 'Khách Bí Mật',
  phone: '0912345678',
  note: 'mang theo vợt đỏ',
  reason: 'lý do riêng tư',
};

const DATE = dateIn(3);
const at = (startMinute: number) => ({ date: DATE, startMinute, endMinute: startMinute + 60 });

/** A venue with one of everything. Every call gets a fresh one, so none can disturb the next. */
async function createWorld() {
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.venue.deleteMany({ where: { courts: { none: {} } } });
  const venue = await createVenue(app, ids.owner);
  const pending = await createVenue(app, ids.owner, { status: 'PENDING_APPROVAL' });
  // The other owner has a venue too: "owns something" must not be enough
  await createVenue(app, ids.otherOwner);
  const court = venue.courts[0]!;
  const who = { courtId: court.id, userId: ids.customer };
  const personal = {
    ...{ customerName: SECRETS.name, customerPhone: SECRETS.phone, note: SECRETS.note },
  };
  const booking = await createBooking(app, who, DATE, 1080, 1140, personal);
  const played = await createBooking(app, who, dateIn(0), 0, 60, {
    ...personal,
    startAt: new Date(Math.floor(Date.now() / 1_800_000) * 1_800_000 - 3_600_000),
    endAt: new Date(Math.floor(Date.now() / 1_800_000) * 1_800_000),
  });
  const cancelled = await createBooking(app, who, DATE, 1140, 1200, {
    ...personal,
    ...{ status: 'CANCELLED', cancelledAt: new Date(), cancelReason: SECRETS.reason },
  });
  const refund = await prisma.payment.create({
    data: {
      ...{ bookingId: cancelled.id, txnRef: `ACCESS-${cancelled.code}`, amount: 30_000 },
      ...{ status: 'REFUND_PENDING', refundAmount: 30_000, paidAt: new Date() },
    },
  });
  return { venue, pending, court, booking, played, cancelled, refund };
}
type World = Awaited<ReturnType<typeof createWorld>>;

const newVenue = {
  ...{ name: 'Sân mới', address: '1 Đường Thử', district: 'Quận Thử', city: 'Thành phố Thử' },
  ...{ phone: '0900000001', openMinute: 480, closeMinute: 1320 },
};

/** [route, address, body, answer for the owner of the data, answer for another owner] */
type OwnerRow = [string, (world: World) => string, object | undefined, number, number];
const OWNER_ROUTES: OwnerRow[] = [
  // The first two and the dashboard have no id: another owner gets an answer, about his own venues
  ['get owner/venues', () => 'owner/venues', undefined, 200, 200],
  ['post owner/venues', () => 'owner/venues', newVenue, 201, 201],
  ['get owner/venues/:id', ({ venue }) => `owner/venues/${venue.id}`, undefined, 200, 404],
  ['patch owner/venues/:id', ({ venue }) => `owner/venues/${venue.id}`, { name: 'X' }, 200, 404],
  [
    'post owner/venues/:id/courts',
    ({ venue }) => `owner/venues/${venue.id}/courts`,
    { name: 'Sân X', sport: 'BADMINTON' },
    ...([201, 404] as const),
  ],
  ['patch owner/courts/:id', ({ court }) => `owner/courts/${court.id}`, { name: 'X' }, 200, 404],
  [
    'put owner/courts/:id/price-rules',
    ({ court }) => `owner/courts/${court.id}/price-rules`,
    { rules: [] },
    ...([200, 404] as const),
  ],
  [
    'get owner/venues/:id/calendar',
    ({ venue }) => `owner/venues/${venue.id}/calendar?from=${DATE}&to=${DATE}`,
    undefined,
    ...([200, 404] as const),
  ],
  [
    'post owner/courts/:id/walk-ins',
    ({ court }) => `owner/courts/${court.id}/walk-ins`,
    { ...at(1200), customerName: 'Anh Tư' },
    ...([201, 404] as const),
  ],
  [
    'post owner/courts/:id/walk-ins/quote',
    ({ court }) => `owner/courts/${court.id}/walk-ins/quote`,
    at(1200),
    ...([200, 404] as const),
  ],
  [
    'post owner/courts/:id/blocks',
    ({ court }) => `owner/courts/${court.id}/blocks`,
    at(1200),
    ...([201, 404] as const),
  ],
  [
    'post owner/bookings/:id/no-show',
    ({ played }) => `owner/bookings/${played.id}/no-show`,
    undefined,
    ...([200, 404] as const),
  ],
  [
    'get owner/reports/summary',
    ({ venue }) => `owner/reports/summary?from=${DATE}&to=${DATE}&venueId=${venue.id}`,
    undefined,
    ...([200, 404] as const),
  ],
];

/** [route, address, body, answer for an admin] */
const ADMIN_ROUTES: [string, (world: World) => string, object | undefined, number][] = [
  ['get admin/venues', () => 'admin/venues', undefined, 200],
  ['get admin/venues/:id', ({ pending }) => `admin/venues/${pending.id}`, undefined, 200],
  [
    'post admin/venues/:id/approve',
    ({ pending }) => `admin/venues/${pending.id}/approve`,
    undefined,
    200,
  ],
  [
    'post admin/venues/:id/reject',
    ({ pending }) => `admin/venues/${pending.id}/reject`,
    { reason: 'Thiếu ảnh.' },
    200,
  ],
  ['get admin/refunds', () => 'admin/refunds', undefined, 200],
  [
    'post admin/refunds/:paymentId/complete',
    ({ refund }) => `admin/refunds/${refund.id}/complete`,
    undefined,
    200,
  ],
];

/** Everything that a call could have changed. */
const databaseNow = async () =>
  JSON.stringify([
    await prisma.venue.findMany({ orderBy: { id: 'asc' } }),
    await prisma.court.findMany({ orderBy: { id: 'asc' }, include: { priceRules: true } }),
    await prisma.booking.findMany({ orderBy: { id: 'asc' } }),
    await prisma.payment.findMany({ orderBy: { id: 'asc' } }),
  ]);

const call = (route: string, role: Role, path: string, body?: object) => {
  const method = route.split(' ')[0] as 'get' | 'post' | 'put' | 'patch';
  return api(app, cookies[role])[method](path).send(body);
};

it('has a line for every route of the application', () => {
  const express = app.getHttpAdapter().getInstance() as { router: { stack: RouterLayer[] } };
  const routes = express.router.stack
    .flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map(
            (method) => `${method} ${route.path.slice('/api/v1/'.length)}`,
          )
        : [],
    )
    .filter((route) => /^\w+ (owner|admin)\b/.test(route));
  const listed = [...OWNER_ROUTES, ...ADMIN_ROUTES].map(([route]) => route);
  expect(routes.sort()).toEqual(listed.sort());
});

describe('under /owner', () => {
  it.each(OWNER_ROUTES)('%s', async (route, pathOf, body, forOwner, forOther) => {
    const world = await createWorld();
    const path = pathOf(world);
    const before = await databaseNow();
    for (const [role, expected] of [
      ['guest', 401],
      ['customer', 403],
      ['admin', 403],
    ] as const) {
      const { status, text } = await call(route, role, path, body);
      expect([role, status]).toEqual([role, expected]);
      expect(text).not.toContain(world.venue.name);
    }
    // Asked before the real owner: afterwards there might be nothing left to change
    const other = await call(route, 'otherOwner', path, body);
    expect(other.status).toBe(forOther);
    expect(other.text).not.toContain(world.venue.name);
    expect(other.text).not.toContain(SECRETS.name);
    if (route !== 'post owner/venues') expect(await databaseNow()).toBe(before);

    expect((await call(route, 'owner', path, body)).status).toBe(forOwner);
    const onlyReads = route.startsWith('get ') || route.endsWith('/quote');
    expect((await databaseNow()) === before).toBe(onlyReads);
  });

  it('answers the same for a venue of somebody else and for one that does not exist', async () => {
    const { venue } = await createWorld();
    const unknown = '00000000-0000-4000-8000-000000000000';
    const answers = await Promise.all(
      [venue.id, unknown].map((id) => call('get', 'otherOwner', `owner/venues/${id}`)),
    );
    const [mine, none] = answers.map(({ status, body }) => ({ status, ...body, requestId: '' }));
    expect(mine).toEqual(none);
  });
});

describe('under /admin', () => {
  it.each(ADMIN_ROUTES)('%s', async (route, pathOf, body, forAdmin) => {
    const world = await createWorld();
    const path = pathOf(world);
    const before = await databaseNow();
    for (const [role, expected] of [
      ['guest', 401],
      ['customer', 403],
      ['owner', 403],
      ['otherOwner', 403],
    ] as const) {
      const { status, text } = await call(route, role, path, body);
      expect([role, status]).toEqual([role, expected]);
      expect(text).not.toContain('@example.test');
    }
    expect(await databaseNow()).toBe(before);

    const { status, text } = await call(route, 'admin', path, body);
    expect(status).toBe(forAdmin);
    expect(text).not.toMatch(/password|argon2|hash/i);
    if (route.startsWith('post ')) expect(await databaseNow()).not.toBe(before);
  });
});

describe('cancelling, which customers and owners share', () => {
  it.each([
    ['guest', 401],
    ['otherOwner', 404],
    ['admin', 403],
    ['owner', 200],
    ['customer', 200],
  ] as const)('answers a %s with %d', async (role, expected) => {
    const { booking } = await createWorld();
    const before = await databaseNow();
    const { status } = await call('post', role, `bookings/${booking.id}/cancel`);
    expect(status).toBe(expected);
    expect((await databaseNow()) === before).toBe(expected !== 200);
  });
});

describe('who cancelled and who sent the money back', () => {
  it('tells the customer the side, and only admins the name', async () => {
    const { booking, refund } = await createWorld();
    await prisma.user.update({ where: { id: ids.owner }, data: { fullName: 'Chủ Sân Kín' } });
    await prisma.user.update({ where: { id: ids.admin }, data: { fullName: 'Quản Trị Kín' } });
    expect((await call('post', 'owner', `bookings/${booking.id}/cancel`)).status).toBe(200);
    const done = await call('post', 'admin', `admin/refunds/${refund.id}/complete`);
    expect(done.body.refundedBy).toBe('Quản Trị Kín');

    const mine = await call('get', 'customer', `bookings/${booking.id}`);
    expect(mine.body.cancelledBy).toBe('OWNER');
    const refunded = await call('get', 'customer', `bookings/${refund.bookingId}`);
    expect(refunded.body.payments).toEqual([expect.objectContaining({ status: 'REFUNDED' })]);
    const list = await call('get', 'customer', 'me/bookings');
    for (const { text } of [mine, refunded, list]) {
      for (const secret of ['Kín', ids.owner, ids.admin, 'owner@example', 'refundedBy', 'ById']) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

describe('what everybody can read', () => {
  it('never contains the name, phone or note of a customer', async () => {
    const { venue, booking } = await createWorld();
    const walkIn = await call('post', 'owner', `owner/courts/${venue.courts[0]!.id}/walk-ins`, {
      ...at(1200),
      ...{ customerName: SECRETS.name, customerPhone: SECRETS.phone, note: SECRETS.note },
    });
    expect(walkIn.status).toBe(201);
    // To know that the search below would find them
    const calendar = await call(
      ...(['get', 'owner', `owner/venues/${venue.id}/calendar?from=${DATE}&to=${DATE}`] as const),
    );
    for (const secret of [SECRETS.name, SECRETS.phone, SECRETS.note]) {
      expect(calendar.text).toContain(secret);
    }

    const pages = [
      'venues',
      `venues?date=${DATE}`,
      'venues/districts',
      `venues/${venue.slug}`,
      `venues/${venue.id}/availability?date=${DATE}`,
      `bookings/${booking.id}`,
    ];
    for (const role of ['guest', 'otherOwner', 'admin'] as const) {
      for (const page of pages) {
        const { text } = await call('get', role, page);
        for (const secret of [...Object.values(SECRETS), booking.id, booking.code, ids.customer]) {
          expect(text).not.toContain(secret);
        }
        expect(text).not.toMatch(/customerName|customerPhone|cancelReason|passwordHash/);
      }
    }
  });
});
