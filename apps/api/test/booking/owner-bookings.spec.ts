import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { CalendarResponse, OwnerBooking, ReportSummaryResponse } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import {
  allWeek,
  api,
  createBooking,
  createVenue,
  dateIn,
  signUp,
  type TestApp,
} from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from './helpers';
import { addPayment } from './vnpay-helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let owner: { id: string; cookie: string };
let otherOwner: { id: string; cookie: string };
let customer: Customer;
/** Open 17:00-21:00, 100.000 per hour until 19:00 and 160.000 after that. */
let venue: Awaited<ReturnType<typeof createVenue>>;
let courtId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  await app.listen(0);
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  otherOwner = await signUp(app, 'other@example.test', 'OWNER');
  [customer] = (await createCustomers(app, 1)) as [Customer];
}, 180_000);

beforeEach(async () => {
  venue = await createVenue(app, owner.id, {
    courts: [{ rules: [...allWeek(1020, 1140, 100_000), ...allWeek(1140, 1260, 160_000)] }],
  });
  courtId = venue.courts[0]!.id;
});

afterEach(async () => {
  jest.useRealTimers();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.priceRule.deleteMany();
  await prisma.court.deleteMany();
  await prisma.venue.deleteMany();
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const HOUR = 60 * 60_000;
const tomorrow = dateIn(1);
/** 18:00-20:00 tomorrow */
const range = { date: tomorrow, startMinute: 1080, endMinute: 1200 };

const walkIn = (body: object = {}, cookie = owner.cookie, court = courtId) =>
  api(app, cookie)
    .post(`owner/courts/${court}/walk-ins`)
    .send({ ...range, customerName: 'Anh Tư', ...body });
const block = (body: object = {}, cookie = owner.cookie, court = courtId) =>
  api(app, cookie)
    .post(`owner/courts/${court}/blocks`)
    .send({ ...range, ...body });
const noShow = (id: string, cookie = owner.cookie) =>
  api(app, cookie).post(`owner/bookings/${id}/no-show`);
const cancel = (id: string, cookie = owner.cookie, body?: object) =>
  api(app, cookie).post(`bookings/${id}/cancel`).send(body);
const calendar = async (from = tomorrow, to = from, cookie = owner.cookie) =>
  (await api(app, cookie).get(`owner/venues/${venue.id}/calendar`).query({ from, to }).expect(200))
    .body as CalendarResponse;

/** An online booking of the customer, straight to the database. */
const online = (overrides: Parameters<typeof createBooking>[5] = {}, start = 1080, end = 1140) =>
  createBooking(app, { courtId, userId: customer.id }, tomorrow, start, end, {
    customerName: customer.fullName,
    customerPhone: customer.phone,
    ...overrides,
  });
const savedStatus = async (id: string) =>
  (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

describe('a walk-in', () => {
  it('is confirmed at once, with the price of the API and no deposit', async () => {
    // Amounts that a browser sends are ignored
    const response = await walkIn({
      customerPhone: '+84 912 345 678',
      note: 'Trả tiền mặt',
      totalAmount: 1,
      depositAmount: 1,
      status: 'COMPLETED',
    });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.any(String),
      code: expect.stringMatching(/^CB/),
      courtId,
      source: 'WALK_IN',
      status: 'CONFIRMED',
      startAt: instantOf(tomorrow, 1080).toISOString(),
      endAt: instantOf(tomorrow, 1200).toISOString(),
      holdExpiresAt: null,
      customerName: 'Anh Tư',
      customerPhone: '0912345678',
      note: 'Trả tiền mặt',
      // 18:00-19:00 for 100.000 and 19:00-20:00 for 160.000
      totalAmount: 260_000,
      depositAmount: 0,
      payAtVenueAmount: 260_000,
    });
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: response.body.id } });
    expect(row).toMatchObject({ userId: null, createdById: owner.id });
  });

  it('needs a name, but no phone and no note', async () => {
    expect((await walkIn({ customerPhone: '' })).body).toMatchObject({
      customerPhone: null,
      note: null,
    });
    expect((await walkIn({ customerName: ' ' })).body.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['30 minutes', { endMinute: 1110 }],
    ['4 and a half hours', { startMinute: 1020, endMinute: 1290 }],
    ['a quarter past', { startMinute: 1095 }],
  ])('cannot last or start at %s', async (_name, body) => {
    const response = await walkIn(body);
    expect(response.status).toBe(400);
    expect(await prisma.booking.count()).toBe(0);
  });

  it('needs a price for every half hour', async () => {
    await prisma.priceRule.deleteMany({ where: { courtId, startMinute: 1140 } });
    expect((await walkIn()).body.code).toBe('PRICE_NOT_SET');
    expect((await walkIn({ endMinute: 1140 })).status).toBe(201);
  });
});

describe('a block', () => {
  it('costs nothing and can take the whole day', async () => {
    const response = await block({ startMinute: 1020, endMinute: 1260, note: 'Sửa mái' });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      source: 'BLOCK',
      status: 'CONFIRMED',
      customerName: null,
      customerPhone: null,
      note: 'Sửa mái',
      totalAmount: 0,
      depositAmount: 0,
      payAtVenueAmount: 0,
    });
    const answer = await book(app, customer, { courtId, ...range });
    expect(answer.body.code).toBe('SLOT_TAKEN');
  });

  it('works for half an hour and without a price', async () => {
    await prisma.priceRule.deleteMany({ where: { courtId } });
    expect((await block({ endMinute: 1110 })).status).toBe(201);
    expect((await block({ startMinute: 1200, endMinute: 1200 })).status).toBe(400);
  });
});

describe('the time', () => {
  /** Stops the clock at this moment of tomorrow and signs the owner in. */
  const at = (minute: number, ms = 0) => {
    freezeTime(new Date(instantOf(tomorrow, minute).getTime() + ms));
    return cookieFor(app, owner.id);
  };

  // They often come first and are written down when they are already playing
  it('of a walk-in only has to end in the future, and costs the full price', async () => {
    let cookie = await at(1200);
    expect((await walkIn({}, cookie)).body.code).toBe('TIME_IN_PAST');
    expect((await walkIn({ date: dateIn(-1) }, cookie)).body.code).toBe('TIME_IN_PAST');
    cookie = await at(1200, -1);
    const response = await walkIn({}, cookie);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'CONFIRMED', totalAmount: 260_000 });
  });

  it('of a walk-in is at most 14 days ahead', async () => {
    expect((await walkIn({ date: dateIn(15) })).body.code).toBe('TOO_FAR_AHEAD');
    expect((await walkIn({ date: dateIn(14) })).status).toBe(201);
  });

  it('of a block has to start in the future', async () => {
    let cookie = await at(1080);
    expect((await block({}, cookie)).body.code).toBe('TIME_IN_PAST');
    cookie = await at(1080, -1);
    expect((await block({}, cookie)).status).toBe(201);
  });

  it('of a block is at most 90 days ahead, and customers find those hours taken', async () => {
    expect((await block({ date: dateIn(91) })).body.code).toBe('TOO_FAR_AHEAD');
    const date = dateIn(90);
    expect((await block({ date })).status).toBe(201);
    const freeHour = { courtId, date, startMinute: 1020, endMinute: 1080 };
    expect((await book(app, customer, freeHour)).body.code).toBe('TOO_FAR_AHEAD');

    // 14 days before it, customers can book that day
    freezeTime(instantOf(dateIn(76), 600));
    expect(dateIn(14)).toBe(date);
    const cookie = await cookieFor(app, customer.id);
    const grid = await api(app).get(`venues/${venue.id}/availability`).query({ date }).expect(200);
    const { slots } = grid.body.courts[0];
    expect(
      slots
        .filter(({ status }: { status: string }) => status !== 'AVAILABLE')
        .map(({ startMinute }: { startMinute: number }) => startMinute),
    ).toEqual([1080, 1110, 1140, 1170]);
    const answer = await book(app, { ...customer, cookie }, { ...range, courtId, date });
    expect(answer.body.code).toBe('SLOT_TAKEN');
  });

  it('of a customer still has to start in the future', async () => {
    await at(1080);
    const cookie = await cookieFor(app, customer.id);
    const request = { ...range, courtId };
    expect((await api(app).post('bookings/quote').send(request)).body.code).toBe('TIME_IN_PAST');
    const answer = await book(app, { ...customer, cookie }, request);
    expect(answer.body.code).toBe('TIME_IN_PAST');
  });
});

describe('the price of a walk-in', () => {
  const quote = (body: object = {}, cookie = owner.cookie, court = courtId) =>
    api(app, cookie)
      .post(`owner/courts/${court}/walk-ins/quote`)
      .send({ ...range, ...body });

  it('is known before, also when the game has started', async () => {
    freezeTime(instantOf(tomorrow, 1085));
    const cookie = await cookieFor(app, owner.id);
    const response = await quote({}, cookie);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      courtId,
      startAt: instantOf(tomorrow, 1080).toISOString(),
      endAt: instantOf(tomorrow, 1200).toISOString(),
      slots: [
        { startMinute: 1080, price: 50_000 },
        { startMinute: 1110, price: 50_000 },
        { startMinute: 1140, price: 80_000 },
        { startMinute: 1170, price: 80_000 },
      ],
      totalAmount: 260_000,
      depositAmount: 0,
      payAtVenueAmount: 260_000,
    });
    expect(await prisma.booking.count()).toBe(0);
    expect((await walkIn({}, cookie)).body.totalAmount).toBe(260_000);
  });

  it('is refused for the same reasons as the walk-in', async () => {
    expect((await quote({ date: dateIn(-1) })).body.code).toBe('TIME_IN_PAST');
    expect((await quote({ date: dateIn(15) })).body.code).toBe('TOO_FAR_AHEAD');
    expect((await quote({ endMinute: 1290 })).body.code).toBe('OUTSIDE_OPENING_HOURS');
    expect((await quote({ endMinute: 1110 })).body.code).toBe('VALIDATION_ERROR');
    await prisma.priceRule.deleteMany({ where: { courtId, startMinute: 1140 } });
    expect((await quote()).body.code).toBe('PRICE_NOT_SET');
    await prisma.court.update({ where: { id: courtId }, data: { isActive: false } });
    expect((await quote()).body.code).toBe('COURT_UNAVAILABLE');
  });

  it('is only for the owner of the court', async () => {
    expect((await quote({}, otherOwner.cookie)).status).toBe(404);
    expect((await quote({}, customer.cookie)).status).toBe(403);
    expect((await quote({}, '')).status).toBe(401);
  });
});

describe.each([
  ['walk-in', walkIn],
  ['block', block],
])('a %s', (_name, create) => {
  const expectRefused = async (body: object, code: string, cookie = owner.cookie) => {
    const response = await create(body, cookie);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe(code);
    expect(await prisma.booking.count()).toBe(0);
  };

  it('stays within the opening hours', async () => {
    await expectRefused({ startMinute: 990, endMinute: 1080 }, 'OUTSIDE_OPENING_HOURS');
    await expectRefused({ startMinute: 1200, endMinute: 1290 }, 'OUTSIDE_OPENING_HOURS');
  });

  it('needs a court that is switched on, in an approved venue', async () => {
    await prisma.court.update({ where: { id: courtId }, data: { isActive: false } });
    await expectRefused({}, 'COURT_UNAVAILABLE');
    await prisma.court.update({ where: { id: courtId }, data: { isActive: true } });
    for (const status of ['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED'] as const) {
      const rejectionReason = status === 'REJECTED' ? 'Thiếu ảnh' : null;
      await prisma.venue.update({ where: { id: venue.id }, data: { status, rejectionReason } });
      await expectRefused({}, 'COURT_UNAVAILABLE');
    }
  });

  it('never takes hours that somebody has', async () => {
    const taken = await online();
    const response = await create();
    expect([response.status, response.body.code]).toEqual([409, 'SLOT_TAKEN']);
    expect(await prisma.booking.findMany({ select: { id: true } })).toEqual([{ id: taken.id }]);
    // Right after it is fine
    expect((await create({ startMinute: 1140 })).status).toBe(201);
  });

  it('waits for a customer who is paying, but not for one who did not pay in time', async () => {
    const hold = await online({
      status: 'PENDING_PAYMENT',
      holdExpiresAt: new Date(Date.now() + HOUR),
    });
    expect((await create()).body.code).toBe('SLOT_TAKEN');
    // The hold is over, and the job has not run
    await prisma.booking.update({ where: { id: hold.id }, data: { holdExpiresAt: new Date() } });
    expect((await create()).status).toBe(201);
    expect(await savedStatus(hold.id)).toBe('EXPIRED');
  });

  it('is only for the owner of the court', async () => {
    expect((await create({}, otherOwner.cookie)).status).toBe(404);
    expect((await create({}, customer.cookie)).status).toBe(403);
    expect((await create({}, '')).status).toBe(401);
    expect((await create({}, owner.cookie, '00000000-0000-4000-8000-000000000000')).status).toBe(
      404,
    );
    expect(await prisma.booking.count()).toBe(0);
  });
});

describe('the calendar', () => {
  it('shows who has the court, and nothing that is cancelled or expired', async () => {
    const paid = await online();
    await online({ status: 'CANCELLED' }, 1140, 1200);
    await online({ status: 'EXPIRED' }, 1140, 1200);
    // Over, but the job has not run
    await online({ status: 'PENDING_PAYMENT', holdExpiresAt: new Date() }, 1140, 1200);
    const holdExpiresAt = new Date(Date.now() + HOUR);
    const hold = await online({ status: 'PENDING_PAYMENT', holdExpiresAt }, 1200, 1260);
    const { body: counter } = await walkIn({ startMinute: 1020, endMinute: 1080 });

    const response = await calendar();
    expect(response).toMatchObject({
      venueId: venue.id,
      from: tomorrow,
      to: tomorrow,
      openMinute: 1020,
      closeMinute: 1260,
      courts: [{ id: courtId, name: 'Sân 1', sport: 'BADMINTON', isActive: true }],
    });
    expect(response.bookings).toEqual([
      counter,
      expect.objectContaining({
        id: paid.id,
        source: 'ONLINE',
        status: 'CONFIRMED',
        customerName: customer.fullName,
        customerPhone: customer.phone,
        totalAmount: 100_000,
        depositAmount: 30_000,
        payAtVenueAmount: 70_000,
      }),
      expect.objectContaining({
        id: hold.id,
        status: 'PENDING_PAYMENT',
        holdExpiresAt: holdExpiresAt.toISOString(),
      }),
    ]);
  });

  it('uses the clock, not the status that the job has written', async () => {
    const played = await online();
    const hold = await online(
      { status: 'PENDING_PAYMENT', holdExpiresAt: instantOf(tomorrow, 1150) },
      1140,
      1200,
    );
    const at = async (minute: number) => {
      freezeTime(instantOf(tomorrow, minute));
      const cookie = await cookieFor(app, owner.id);
      return (await calendar(tomorrow, tomorrow, cookie)).bookings.map(({ id, status }) => [
        id,
        status,
      ]);
    };
    expect(await at(1139)).toEqual([
      [played.id, 'CONFIRMED'],
      [hold.id, 'PENDING_PAYMENT'],
    ]);
    expect(await at(1140)).toEqual([
      [played.id, 'COMPLETED'],
      [hold.id, 'PENDING_PAYMENT'],
    ]);
    expect(await at(1150)).toEqual([[played.id, 'COMPLETED']]);
  });

  it('puts bookings around midnight in Vietnam on the right day', async () => {
    const dates = [dateIn(1), dateIn(2), dateIn(3), dateIn(4)] as const;
    const at = (date: string, start: number, end: number) =>
      createBooking(app, { courtId, userId: customer.id }, date, start, end);
    // 23:00-24:00 and 00:00-01:00. In UTC both are 16:00-18:00 of the same day.
    const [, late2, early3, late3] = await Promise.all([
      at(dates[0], 1380, 1440),
      at(dates[1], 1380, 1440),
      at(dates[2], 0, 60),
      at(dates[2], 1380, 1440),
      at(dates[3], 0, 60),
    ]);
    const ids = async (from: string, to: string) =>
      (await calendar(from, to)).bookings.map(({ id }) => id);
    expect(await ids(dates[1], dates[1])).toEqual([late2.id]);
    expect(await ids(dates[2], dates[2])).toEqual([early3.id, late3.id]);
    expect(await ids(dates[1], dates[2])).toEqual([late2.id, early3.id, late3.id]);
  });

  it('keeps a court that was switched off as long as it has bookings', async () => {
    const [second, third] = await Promise.all(
      ['Sân 2', 'Sân 10'].map((name) =>
        prisma.court.create({
          data: { venueId: venue.id, name, sport: 'PICKLEBALL', isActive: false },
        }),
      ),
    );
    const old = await createBooking(
      app,
      { courtId: second!.id, userId: customer.id },
      tomorrow,
      1080,
      1140,
    );
    const response = await calendar();
    expect(response.courts.map(({ name, isActive }) => [name, isActive])).toEqual([
      ['Sân 1', true],
      ['Sân 2', false],
    ]);
    expect(response.bookings.map(({ id }) => id)).toEqual([old.id]);
    expect((await calendar(dateIn(2))).courts.map(({ id }) => id)).toEqual([courtId]);
    expect(third!.isActive).toBe(false);
  });

  it('still shows bookings outside opening hours that were shortened later', async () => {
    const early = await online({}, 1020, 1080);
    await prisma.venue.update({ where: { id: venue.id }, data: { openMinute: 1140 } });
    expect((await calendar()).bookings.map(({ id }) => id)).toEqual([early.id]);
  });

  it('is only for the owner of the venue, and at most 31 days', async () => {
    const get = (cookie: string, query: object, id = venue.id) =>
      api(app, cookie).get(`owner/venues/${id}/calendar`).query(query);
    const day = { from: tomorrow, to: tomorrow };
    await get(otherOwner.cookie, day).expect(404);
    await get(customer.cookie, day).expect(403);
    await get('', day).expect(401);
    await get(owner.cookie, day, '00000000-0000-4000-8000-000000000000').expect(404);
    await get(owner.cookie, { from: '2026-12-01', to: '2026-12-31' }).expect(200);
    await get(owner.cookie, { from: '2026-12-01', to: '2027-01-01' }).expect(400);
    await get(owner.cookie, { from: '2026-12-02', to: '2026-12-01' }).expect(400);
    await get(owner.cookie, {}).expect(400);
  });
});

describe('cancelling by the owner', () => {
  it.each([24 * HOUR, 1])(
    'gives the whole deposit back, also %d ms before the start',
    async (msBefore) => {
      const booking = await online();
      const payment = await addPayment(app, booking, { status: 'SUCCESS', paidAt: new Date() });
      freezeTime(new Date(booking.startAt.getTime() - msBefore));
      const response = await cancel(booking.id, await cookieFor(app, owner.id), {
        reason: 'Sân bị dột.',
      });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Sân bị dột.',
        cancelledBy: 'OWNER',
      });
      const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      expect(row).toMatchObject({ cancelledById: owner.id, cancelledAt: expect.any(Date) });
      // The customer learns which side it was, but not who
      const seen = await api(app, await cookieFor(app, customer.id)).get(`bookings/${booking.id}`);
      expect(seen.body.cancelledBy).toBe('OWNER');
      expect(JSON.stringify(seen.body)).not.toContain(owner.id);
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
        status: 'REFUND_PENDING',
        amount: 30_000,
        refundAmount: 30_000,
      });
    },
  );

  it.each([
    ['walk-in', walkIn],
    ['block', block],
  ])('frees the hours of a %s', async (_name, create) => {
    const { id } = (await create().expect(201)).body as OwnerBooking;
    const { body } = await cancel(id).expect(200);
    expect(body).toMatchObject({ status: 'CANCELLED', cancelledBy: 'OWNER', payments: [] });
    expect((await calendar()).bookings).toEqual([]);
    expect((await book(app, customer, { courtId, ...range })).status).toBe(201);
  });

  it.each([
    ['walk-in', walkIn],
    ['block', block],
  ])('is not possible once a %s has started', async (_name, create) => {
    const { id } = (await create().expect(201)).body as OwnerBooking;
    freezeTime(instantOf(tomorrow, 1080));
    const response = await cancel(id, await cookieFor(app, owner.id));
    expect([response.status, response.body.code]).toEqual([409, 'BOOKING_STARTED']);
    expect(await savedStatus(id)).toBe('CONFIRMED');
  });

  // The diagram in section 4 only lets the customer do this
  it('is not possible while the customer may be paying', async () => {
    const holdExpiresAt = new Date(Date.now() + HOUR);
    const hold = await online({ status: 'PENDING_PAYMENT', holdExpiresAt });
    const response = await cancel(hold.id);
    expect([response.status, response.body.code]).toEqual([409, 'INVALID_STATUS']);
    expect((await cancel(hold.id, customer.cookie)).status).toBe(200);
  });

  it('does not change what the customer got back by cancelling first', async () => {
    const booking = await online();
    const payment = await addPayment(app, booking, { status: 'SUCCESS', paidAt: new Date() });
    freezeTime(new Date(booking.startAt.getTime() - 7 * HOUR));
    await cancel(booking.id, await cookieFor(app, customer.id)).expect(200);
    const { body } = await cancel(booking.id, await cookieFor(app, owner.id)).expect(200);
    expect(body.cancelledBy).toBe('CUSTOMER');
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row.cancelledById).toBe(customer.id);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
      status: 'REFUND_PENDING',
      refundAmount: 15_000,
    });
  });

  it('is only for the owner of the venue', async () => {
    const booking = await online();
    expect((await cancel(booking.id, otherOwner.cookie)).status).toBe(404);
    const admin = await signUp(app, 'admin@example.test', 'ADMIN');
    expect((await cancel(booking.id, admin.cookie)).status).toBe(403);
    expect(await savedStatus(booking.id)).toBe('CONFIRMED');
  });
});

describe('a no-show', () => {
  /** Marks the booking of 18:00-19:00 at this minute of the day. */
  const markAt = async (id: string, minute: number, ms = 0) => {
    freezeTime(new Date(instantOf(tomorrow, minute).getTime() + ms));
    return noShow(id, await cookieFor(app, owner.id));
  };

  it('keeps the deposit', async () => {
    const booking = await online();
    const payment = await addPayment(app, booking, { status: 'SUCCESS', paidAt: new Date() });
    const response = await markAt(booking.id, 1080);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: booking.id, status: 'NO_SHOW' });
    expect(await savedStatus(booking.id)).toBe('NO_SHOW');
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(payment);
    // A double click
    expect((await markAt(booking.id, 1090)).body).toMatchObject({ status: 'NO_SHOW' });
  });

  // After the end the job may have written COMPLETED or not. That must not make a difference.
  describe.each(['CONFIRMED', 'COMPLETED'] as const)('while %s is stored', (stored) => {
    it.each([
      ['at the end', 1140, 0, 200],
      ['24 hours after the end', 1140 + 1440, 0, 200],
      ['one millisecond later', 1140 + 1440, 1, 409],
    ])('%s answers', async (_name, minute, ms, status) => {
      const booking = await online({ status: stored });
      const response = await markAt(booking.id, minute, ms);
      expect(response.status).toBe(status);
      if (status === 409) expect(response.body.code).toBe('INVALID_STATUS');
      expect(await savedStatus(booking.id)).toBe(status === 200 ? 'NO_SHOW' : stored);
    });
  });

  it.each([
    ['one millisecond before the start', 1080, -1, 409],
    ['at the start', 1080, 0, 200],
  ])('%s answers', async (_name, minute, ms, status) => {
    const booking = await online();
    expect((await markAt(booking.id, minute, ms)).status).toBe(status);
    expect(await savedStatus(booking.id)).toBe(status === 200 ? 'NO_SHOW' : 'CONFIRMED');
  });

  it('is possible for a walk-in, but not for a block', async () => {
    const counter = (await walkIn({ endMinute: 1140 }).expect(201)).body as OwnerBooking;
    const blocked = (await block({ startMinute: 1140 }).expect(201)).body as OwnerBooking;
    expect((await markAt(counter.id, 1080)).status).toBe(200);
    expect((await markAt(blocked.id, 1140)).body.code).toBe('INVALID_STATUS');
    expect((await markAt(blocked.id, 1200)).body.code).toBe('INVALID_STATUS');
  });

  it.each(['CANCELLED', 'EXPIRED', 'PENDING_PAYMENT'] as const)(
    'is refused for a booking that is %s',
    async (status) => {
      const booking = await online({ status, holdExpiresAt: instantOf(tomorrow, 1090) });
      expect((await markAt(booking.id, 1080)).body.code).toBe('INVALID_STATUS');
      expect(await savedStatus(booking.id)).toBe(status);
    },
  );

  it('is only for the owner of the venue', async () => {
    const booking = await online();
    expect((await noShow(booking.id, otherOwner.cookie)).status).toBe(404);
    expect((await noShow(booking.id, customer.cookie)).status).toBe(403);
  });
});

it('gives the report the right numbers', async () => {
  const report = async (cookie = owner.cookie) =>
    (
      await api(app, cookie)
        .get('owner/reports/summary')
        .query({ from: tomorrow, to: tomorrow })
        .expect(200)
    ).body as ReportSummaryResponse;
  // 8 half hours are open
  expect(await report()).toMatchObject({ revenue: 0, bookingCount: 0, occupancyRate: 0 });

  // 17:00-18:00 for 100.000. The hour 18:00-19:00 is blocked, which leaves 6 half hours.
  await walkIn({ startMinute: 1020, endMinute: 1080 }).expect(201);
  const { body: blocked } = await block({ endMinute: 1140 }).expect(201);
  expect(await report()).toMatchObject({
    revenue: 100_000,
    bookingCount: 1,
    occupancyRate: 2 / 6,
  });

  // 19:00-20:00 online for 160.000 with a paid deposit of 80.000
  const amounts = { totalAmount: 160_000, depositAmount: 80_000 };
  const absent = await online(amounts, 1140, 1200);
  await addPayment(app, absent, { status: 'SUCCESS', paidAt: new Date() });
  // 20:00-21:00 for 160.000, cancelled by the owner
  const counter = (await walkIn({ startMinute: 1200, endMinute: 1260 }).expect(201)).body;
  expect(await report()).toMatchObject({ revenue: 420_000, bookingCount: 3, occupancyRate: 1 });
  await cancel(counter.id).expect(200);
  await cancel(blocked.id).expect(200);
  expect(await report()).toMatchObject({
    revenue: 260_000,
    bookingCount: 2,
    occupancyRate: 4 / 8,
  });

  // Only the deposit is left of the booking of somebody who did not come, also the next morning
  freezeTime(instantOf(tomorrow, 1440 + 480));
  await app.get(BookingStatusJob).run();
  const cookie = await cookieFor(app, owner.id);
  await noShow(absent.id, cookie).expect(200);
  expect(await report(cookie)).toMatchObject({
    revenue: 180_000,
    bookingCount: 2,
    occupancyRate: 4 / 8,
  });
});
