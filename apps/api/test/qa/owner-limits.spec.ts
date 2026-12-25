import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AvailabilityResponse, CalendarResponse, OwnerBooking } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from '../booking/helpers';
import { allWeek, api, createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { DAY, RULES } from './booking-model';
import { brokenRules, fakeVnpay, reportOf, sendIpn } from './payment-helpers';

// The edges of a day and of a court that is no longer for sale. The random events of
// booking-model.spec.ts come close to these; here each one is checked on every screen at once.

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let ownerId: string;
let customer: Customer;
let venue: Awaited<ReturnType<typeof createVenue>>;
let courtId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: fakeVnpay });
  await app.listen(0);
  prisma = app.get(PrismaService);
  ownerId = (await signUp(app, 'owner@example.test', 'OWNER')).id;
  [customer] = (await createCustomers(app, 1)) as [Customer];
}, 180_000);

/** Open around the clock, at 100.000 an hour. */
beforeEach(async () => {
  venue = await createVenue(app, ownerId, {
    ...{ openMinute: 0, closeMinute: 1440 },
    courts: [{ rules: allWeek(0, 1440, 100_000) }],
  });
  courtId = venue.courts[0]!.id;
  const createdAt = new Date('2026-01-01T00:00:00Z');
  await prisma.court.updateMany({ data: { createdAt } });
});

afterEach(async () => {
  jest.useRealTimers();
  expect(await brokenRules(prisma)).toEqual([]);
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Moments are written as they are on a clock in Vietnam. */
const vietnam = (text: string) => new Date(`${text}+07:00`);
const TUESDAY = '2027-01-05';
const WEDNESDAY = '2027-01-06';

const owner = async () => api(app, await cookieFor(app, ownerId));
const asCustomer = async () => ({ cookie: await cookieFor(app, customer.id) });

const block = async (date: string, startMinute: number, endMinute: number) =>
  (await owner()).post(`owner/courts/${courtId}/blocks`).send({ date, startMinute, endMinute });
const walkIn = async (date: string, startMinute: number, endMinute = startMinute + 60) =>
  (await owner())
    .post(`owner/courts/${courtId}/walk-ins`)
    .send({ date, startMinute, endMinute, customerName: 'Anh Tư' });

/** "00:00 BLOCK" for everything on the calendar of these days. */
async function calendar(from: string, to = from) {
  const { body } = await (
    await owner()
  )
    .get(`owner/venues/${venue.id}/calendar`)
    .query({ from, to });
  const { courts, bookings } = body as CalendarResponse;
  const show = ({ startAt, source, status }: OwnerBooking) => {
    const time = new Date(Date.parse(startAt) + 7 * 3_600_000).toISOString();
    return `${time.slice(5, 16).replace('T', ' ')} ${source} ${status}`;
  };
  return { courts: courts.map(({ isActive }) => isActive), bookings: bookings.map(show) };
}

/** How many half hours of the public grid are free. Null when the court is not shown at all. */
async function freeCells(date: string) {
  const { body } = await api(app).get(`venues/${venue.id}/availability?date=${date}`);
  const court = (body as AvailabilityResponse).courts.find(({ id }) => id === courtId);
  return court ? court.slots.filter(({ status }) => status === 'AVAILABLE').length : null;
}

async function figures(from: string, to = from) {
  const { status, body } = await (
    await owner()
  )
    .get('owner/reports/summary')
    .query({ from, to, venueId: venue.id });
  expect(status).toBe(200);
  const { revenue, bookingCount, occupancyRate } = body;
  return { revenue, bookingCount, occupancyRate };
}

/** An online booking with a payment link for the deposit, and what VNPay says about it. */
async function booked(date: string, startMinute: number, vnpCode?: string) {
  const range = { courtId, date, startMinute, endMinute: startMinute + 60 };
  const { body: booking } = await book(app, await asCustomer(), range);
  const { body: link } = await api(app, (await asCustomer()).cookie).post(
    `bookings/${booking.id}/payments`,
  );
  if (vnpCode) {
    const report = reportOf({ txnRef: link.txnRef, amount: booking.depositAmount, vnpCode });
    expect((await sendIpn(app, report)).body.RspCode).toBe('00');
  }
  return booking.id as string;
}
const paid = (date: string, startMinute: number) => booked(date, startMinute, '00');

describe('a blocked whole day', () => {
  it('ends at midnight, and the hours on both sides stay free', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    expect((await block(TUESDAY, 0, 1440)).status).toBe(201);

    // The last hour before it and the first one after it
    expect((await walkIn('2027-01-04', 1380)).status).toBe(201);
    expect((await walkIn(WEDNESDAY, 0)).status).toBe(201);
    for (const startMinute of [0, 720, 1380]) {
      expect((await walkIn(TUESDAY, startMinute)).body.code).toBe('SLOT_TAKEN');
    }

    expect(await freeCells(TUESDAY)).toBe(0);
    expect(await freeCells(WEDNESDAY)).toBe(46);
    expect((await calendar(TUESDAY)).bookings).toEqual(['01-05 00:00 BLOCK CONFIRMED']);
    expect((await calendar('2027-01-04', WEDNESDAY)).bookings).toEqual([
      '01-04 23:00 WALK_IN CONFIRMED',
      '01-05 00:00 BLOCK CONFIRMED',
      '01-06 00:00 WALK_IN CONFIRMED',
    ]);
    // No time that could be sold is not the same as time that nobody bought
    expect(await figures(TUESDAY)).toEqual({ revenue: 0, bookingCount: 0, occupancyRate: null });
    expect(await figures(WEDNESDAY)).toEqual({
      ...{ revenue: 100_000, bookingCount: 1, occupancyRate: 2 / 48 },
    });
    expect(await figures('2027-01-04', WEDNESDAY)).toEqual({
      ...{ revenue: 200_000, bookingCount: 2, occupancyRate: 4 / 96 },
    });
  });

  it('is refused when only its last hour is booked, and free again once it is cancelled', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    const late = await walkIn(TUESDAY, 1380);
    expect((await block(TUESDAY, 0, 1440)).body.code).toBe('SLOT_TAKEN');
    expect((await block(TUESDAY, 0, 1380)).status).toBe(201);
    await (await owner()).post(`bookings/${late.body.id}/cancel`).expect(200);
    const rest = await block(TUESDAY, 1380, 1440);
    expect(rest.status).toBe(201);
    await (await owner()).post(`bookings/${rest.body.id}/cancel`).expect(200);
    expect(await freeCells(TUESDAY)).toBe(2);
  });
});

describe('at midnight in Vietnam, 17:00 in UTC', () => {
  it.each([
    // One millisecond before Tuesday, its first hour is still to come, and Monday is day 0
    ['2027-01-04T23:59:59.999', '2027-01-04'],
    ['2027-01-05T00:00:00', TUESDAY],
  ])('%s: what can be taken moves on by one day', async (now, today) => {
    freezeTime(vietnam(now));
    const dayAfter = (days: number) =>
      new Date(Date.parse(today) + days * DAY).toISOString().slice(0, 10);
    const take = {
      WALK_IN: (day: string, start: number) => walkIn(day, start),
      BLOCK: (day: string, start: number) => block(day, start, start + 60),
    };
    for (const source of ['BLOCK', 'WALK_IN'] as const) {
      const isTooLate = today === TUESDAY && RULES.takeUntil[source] === 'start';
      const first = await take[source](TUESDAY, 0);
      expect(first.status).toBe(isTooLate ? 409 : 201);
      if (isTooLate) expect(first.body.code).toBe('TIME_IN_PAST');

      // The last day until its last hour, and nothing of the one after it
      const last = RULES.daysAhead[source];
      expect((await take[source](dayAfter(last), 1380)).status).toBe(201);
      expect((await take[source](dayAfter(last + 1), 0)).body.code).toBe('TOO_FAR_AHEAD');
      // Free for the next one
      await prisma.booking.deleteMany({ where: { courtId } });
    }
  });

  it('counts the last hour of a day and the first of the next on different days', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    await paid(TUESDAY, 1380);
    await paid(WEDNESDAY, 0);
    const oneHour = { revenue: 100_000, bookingCount: 1, occupancyRate: 2 / 48 };
    expect(await figures(TUESDAY)).toEqual(oneHour);
    expect(await figures(WEDNESDAY)).toEqual(oneHour);
    expect((await calendar(TUESDAY)).bookings).toEqual(['01-05 23:00 ONLINE CONFIRMED']);
    expect((await calendar(WEDNESDAY)).bookings).toEqual(['01-06 00:00 ONLINE CONFIRMED']);
  });

  it('lets a no-show of the last hour be marked until the next midnight', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    const [one, two] = [await paid(TUESDAY, 1380), await paid(TUESDAY, 1320)];
    const noShow = async (id: string) =>
      (await (await owner()).post(`owner/bookings/${id}/no-show`)).status;

    // The game ended at 00:00 on Wednesday, so 24 hours are over at 00:00 on Thursday
    jest.setSystemTime(vietnam('2027-01-07T00:00:00'));
    expect(await noShow(one)).toBe(200);
    expect(await noShow(two)).toBe(409); // ended an hour earlier
    // The venue keeps the deposit of the first, and has all the money of the second
    expect(await figures(TUESDAY)).toMatchObject({ revenue: 130_000, bookingCount: 2 });
  });
});

// The example of section 4: 80.000 an hour before 17:00 and 120.000 after it, so 160.000 for these
describe('a walk-in from 16:30 to 18:00', () => {
  const hours = { date: TUESDAY, startMinute: 990, endMinute: 1080 };
  const price = { totalAmount: 160_000, depositAmount: 0, payAtVenueAmount: 160_000 };

  beforeEach(async () => {
    const rules = [...allWeek(0, 1020, 80_000), ...allWeek(1020, 1440, 120_000)];
    await prisma.priceRule.deleteMany({ where: { courtId } });
    await prisma.priceRule.createMany({ data: rules.map((rule) => ({ ...rule, courtId })) });
  });
  const quote = async () =>
    (await owner()).post(`owner/courts/${courtId}/walk-ins/quote`).send(hours);

  it.each(['16:29:59.999', '16:30:00', '17:10:00', '17:59:59.999'])(
    'costs the full price at %s',
    async (time) => {
      freezeTime(vietnam(`${TUESDAY}T${time}`));
      if (time !== '16:29:59.999') {
        // Only the counter may do this. Customers and repairs come too late.
        const wanted = { ...hours, courtId };
        const online = await api(app).post('bookings/quote').send(wanted);
        const booked = await book(app, await asCustomer(), wanted);
        for (const { body } of [online, booked, await block(TUESDAY, 990, 1080)]) {
          expect(body.code).toBe('TIME_IN_PAST');
        }
      }
      const asked = await quote();
      expect([asked.status, asked.body]).toEqual([200, expect.objectContaining(price)]);
      const { status, body } = await walkIn(TUESDAY, 990, 1080);
      expect([status, body]).toEqual([201, expect.objectContaining(price)]);
      expect(body.status).toBe('CONFIRMED');
      expect(await figures(TUESDAY)).toMatchObject({ revenue: 160_000, bookingCount: 1 });
    },
  );

  it('is not possible any more at 18:00', async () => {
    freezeTime(vietnam(`${TUESDAY}T18:00:00`));
    expect((await quote()).body.code).toBe('TIME_IN_PAST');
    expect((await walkIn(TUESDAY, 990, 1080)).body.code).toBe('TIME_IN_PAST');
    expect((await calendar(TUESDAY)).bookings).toEqual([]);
  });

  it('does not take the hours of a game that was just played', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    await paid(TUESDAY, 960); // until 17:00
    jest.setSystemTime(vietnam(`${TUESDAY}T17:10:00`));
    expect((await walkIn(TUESDAY, 990, 1080)).body.code).toBe('SLOT_TAKEN');
    expect((await walkIn(TUESDAY, 1020, 1080)).status).toBe(201);
  });

  it('can be a no-show at once, but cancelled only as RULES says', async () => {
    freezeTime(vietnam(`${TUESDAY}T17:10:00`));
    const { id } = (await walkIn(TUESDAY, 990, 1080)).body;
    if (RULES.ownerCancelsUntil.WALK_IN === 'start') {
      const cancelled = await (await owner()).post(`bookings/${id}/cancel`);
      expect([cancelled.status, cancelled.body.code]).toEqual([409, 'BOOKING_STARTED']);
      await (await owner()).post(`owner/bookings/${id}/no-show`).expect(200);
      // Nobody paid anything in advance
      expect(await figures(TUESDAY)).toMatchObject({ revenue: 0, bookingCount: 1 });
    } else {
      await (await owner()).post(`bookings/${id}/cancel`).expect(200);
      expect(await figures(TUESDAY)).toMatchObject({ revenue: 0, bookingCount: 0 });
    }
  });
});

describe('a court that is switched off while it has bookings', () => {
  const switchTo = async (isActive: boolean) =>
    (await owner()).patch(`owner/courts/${courtId}`).send({ isActive }).expect(200);

  it('disappears for customers, but its bookings can still be managed', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    const [cancelled, missed] = [await paid(TUESDAY, 600), await paid(TUESDAY, 720)];
    await switchTo(false);

    expect(await freeCells(TUESDAY)).toBeNull();
    const wanted = { courtId, date: TUESDAY, startMinute: 900, endMinute: 960 };
    expect((await book(app, await asCustomer(), wanted)).body.code).toBe('COURT_UNAVAILABLE');
    expect((await walkIn(TUESDAY, 900)).body.code).toBe('COURT_UNAVAILABLE');
    expect((await block(TUESDAY, 900, 960)).body.code).toBe('COURT_UNAVAILABLE');
    expect(await calendar(TUESDAY)).toEqual({
      courts: [false],
      bookings: ['01-05 10:00 ONLINE CONFIRMED', '01-05 12:00 ONLINE CONFIRMED'],
    });

    // The owner cannot offer the court, so the customer gets everything back
    const { body } = await (await owner()).post(`bookings/${cancelled}/cancel`);
    expect(body.payments).toEqual([
      expect.objectContaining({ status: 'REFUND_PENDING', refundAmount: 30_000 }),
    ]);
    jest.setSystemTime(vietnam('2027-01-05T12:00:00'));
    await (await owner()).post(`owner/bookings/${missed}/no-show`).expect(200);

    // It was in service that day, because somebody had booked it
    expect(await figures(TUESDAY)).toEqual({
      ...{ revenue: 30_000, bookingCount: 1, occupancyRate: 2 / 48 },
    });
    // The day after nobody had: no court, nothing to sell
    expect(await figures(WEDNESDAY)).toEqual({ revenue: 0, bookingCount: 0, occupancyRate: null });
    expect(await calendar(WEDNESDAY)).toEqual({ courts: [], bookings: [] });
  });

  it('is not in service because of a block or a cancelled booking', async () => {
    freezeTime(vietnam('2027-01-04T09:00:00'));
    const cancelled = await paid(TUESDAY, 600);
    await (await owner()).post(`bookings/${cancelled}/cancel`).expect(200);
    expect((await block(TUESDAY, 720, 780)).status).toBe(201);
    await switchTo(false);
    expect(await figures(TUESDAY)).toEqual({ revenue: 0, bookingCount: 0, occupancyRate: null });
    // The block is still in the calendar, so that it can be removed
    expect((await calendar(TUESDAY)).bookings).toEqual(['01-05 12:00 BLOCK CONFIRMED']);
  });
});

it('counts no money that never arrived or goes back', async () => {
  freezeTime(vietnam('2027-01-04T09:00:00'));
  // A link that nobody used, a failed payment, one that VNPay suspects, and a normal one
  for (const vnpCode of [undefined, '24', '07', '00']) {
    const id = await booked(TUESDAY, 1080, vnpCode);
    const { cookie } = await asCustomer();
    await api(app, cookie).post(`bookings/${id}/cancel`).expect(200); // 33 hours before
    expect(await figures(TUESDAY)).toEqual({ revenue: 0, bookingCount: 0, occupancyRate: 0 });
  }
  // The same link again, but now nobody cancels and the hold ends
  await booked(TUESDAY, 1080);
  jest.setSystemTime(vietnam('2027-01-04T09:10:00'));
  expect(await figures(TUESDAY)).toEqual({ revenue: 0, bookingCount: 0, occupancyRate: 0 });
});
