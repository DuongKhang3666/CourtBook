import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AvailabilityResponse, Slot } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from '../booking/helpers';
import { allWeek, api, createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// The grid and POST /bookings are two pieces of code that must agree: every range of free cells
// can be booked, and nothing else can. Both are only asked through HTTP. The clock is frozen, so
// that the tests can stand exactly on a limit.

jest.setTimeout(240_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let ownerId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  await app.listen(0);
  prisma = app.get(PrismaService);
  ownerId = (await signUp(app, 'owner@example.test', 'OWNER')).id;
}, 180_000);

afterEach(() => jest.useRealTimers());

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** A moment in Vietnam. Written out here, so no code of the app decides what it means. */
const moment = (date: string, time: string) => new Date(`${date}T${time}+07:00`);
const minuteAt = (date: string, minute: number) =>
  new Date(moment(date, '00:00:00').getTime() + minute * 60_000);

/** Signed in at the frozen time, otherwise the cookie would count as expired. */
async function customerAt(now: Date) {
  const [customer] = (await createCustomers(app, 1)) as [Customer];
  freezeTime(now);
  return { ...customer, cookie: await cookieFor(app, customer.id) };
}

const gridOf = async (venueId: string, date: string) =>
  (await api(app).get(`venues/${venueId}/availability?date=${date}`).expect(200))
    .body as AvailabilityResponse;

/** The same random numbers on every run, so that a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

const idsOf = (rows: { id: string; status: string }[], status: string) =>
  rows.filter((row) => row.status === status).map((row) => row.id);

describe('a range can be booked exactly when all its cells are AVAILABLE', () => {
  // Thursday 10:00 sharp: the 10:00 cell has just begun. Friday, then Saturday with other prices.
  const TODAY = '2027-03-11';
  const NOW = moment(TODAY, '10:00:00.000');
  const DATES = ['2027-03-10', TODAY, '2027-03-12', '2027-03-13', '2027-03-25', '2027-03-26'];

  it('on days full of holds, walk-ins, blocks, hours without a price and past hours', async () => {
    const random = randomFrom(41);
    const customer = await customerAt(NOW);
    const [stranger] = (await createCustomers(app, 1)) as [Customer];
    // Open from 06:00 until midnight. No price from 13:00 to 14:00, and a cheaper weekend morning.
    const rules = [
      ...allWeek(360, 780, 100_000),
      ...allWeek(840, 1440, 200_000).map((rule) => ({
        ...rule,
        pricePerHour: rule.dayType === 'WEEKEND' ? 260_000 : rule.pricePerHour,
      })),
    ];
    const venue = await createVenue(app, ownerId, {
      openMinute: 360,
      closeMinute: 1440,
      courts: [{ rules }, { rules }],
    });

    let number = 0;
    const kinds: Partial<Prisma.BookingUncheckedCreateInput>[] = [
      { status: 'CONFIRMED' },
      { status: 'CONFIRMED', source: 'WALK_IN', userId: null, depositAmount: 0 },
      { status: 'CONFIRMED', source: 'BLOCK', userId: null, depositAmount: 0, totalAmount: 0 },
      { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(NOW.getTime() + 1) },
      { status: 'PENDING_PAYMENT', holdExpiresAt: NOW }, // just expired, no job has run
      { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(NOW.getTime() - 60_000) },
      { status: 'CANCELLED' },
      { status: 'EXPIRED' },
      { status: 'NO_SHOW' },
    ];
    for (const { id: courtId } of venue.courts) {
      for (const date of DATES) {
        let minute = 360 + 30 * random(4);
        while (minute < 1410) {
          const end = Math.min(1440, minute + 30 * (1 + random(4)));
          await prisma.booking.create({
            data: {
              code: `GRID-${++number}`,
              courtId,
              userId: stranger.id,
              createdById: stranger.id,
              source: 'ONLINE',
              status: 'CONFIRMED',
              startAt: minuteAt(date, minute),
              endAt: minuteAt(date, end),
              totalAmount: 100_000,
              depositAmount: 30_000,
              ...kinds[random(kinds.length)],
            },
          });
          minute = end + 30 * random(5);
        }
      }
    }
    const before = await prisma.booking.findMany({ select: { id: true, status: true } });

    const seen = { accepted: 0, refused: 0 };
    const codes = new Set<string>();
    for (const date of DATES) {
      const grid = await gridOf(venue.id, date);
      for (const court of grid.courts) {
        const cells = new Map<number, Slot>(court.slots.map((slot) => [slot.startMinute, slot]));
        // Every start, also before opening, with the shortest length and a longer one
        for (let startMinute = 300; startMinute <= 1380; startMinute += 30) {
          for (const length of [60, 90 + 30 * random(6)]) {
            const endMinute = startMinute + length;
            if (endMinute > 1440) continue;
            const range = Array.from({ length: length / 30 }, (_, index) =>
              cells.get(startMinute + index * 30),
            );
            const isFree = range.every((cell) => cell?.status === 'AVAILABLE');
            const body = { courtId: court.id, date, startMinute, endMinute };
            const response = await book(app, customer, body);
            const answer = response.status === 201 ? 'accepted' : 'refused';
            const states = range.map((cell) => cell?.status ?? 'CLOSED').join(' ');
            expect({ ...body, states, answer }).toEqual({
              ...body,
              states,
              answer: isFree ? 'accepted' : 'refused',
            });
            seen[answer]++;

            if (answer === 'refused') {
              expect(response.status).toBe(409);
              codes.add(response.body.code);
              continue;
            }
            const price = range.reduce((sum, cell) => sum + cell!.price!, 0);
            expect(response.body.totalAmount).toBe(price);
            // Puts everything back, including the old holds that this booking has cleared
            await prisma.booking.delete({ where: { id: response.body.id } });
            await prisma.booking.updateMany({
              where: { id: { in: idsOf(before, 'PENDING_PAYMENT') } },
              data: { status: 'PENDING_PAYMENT' },
            });
          }
        }
        // Nothing moved while we were asking, so the answers above were compared with the truth
        expect((await gridOf(venue.id, date)).courts).toEqual(grid.courts);
      }
    }
    expect(seen.accepted).toBeGreaterThan(50);
    expect(seen.refused).toBeGreaterThan(200);
    expect([...codes].sort()).toEqual([
      'OUTSIDE_OPENING_HOURS',
      'PRICE_NOT_SET',
      'SLOT_TAKEN',
      'TIME_IN_PAST',
      'TOO_FAR_AHEAD',
    ]);
  });
});

describe('at the edges of time', () => {
  /** What the grid shows for the first cell of the range, and what booking the range answers. */
  async function ask(now: Date, date: string, startMinute: number, endMinute: number) {
    const customer = await customerAt(now);
    const venue = await createVenue(app, ownerId, {
      openMinute: 0,
      closeMinute: 1440,
      courts: [{ rules: allWeek(0, 1440, 100_000) }],
    });
    const { slots } = (await gridOf(venue.id, date)).courts[0]!;
    const { status, body } = await book(app, customer, {
      courtId: venue.courts[0]!.id,
      date,
      startMinute,
      endMinute,
    });
    return {
      cell: slots.find((slot) => slot.startMinute === startMinute)!.status,
      answer: status === 201 ? '201' : body.code,
      times: status === 201 ? [body.startAt, body.endAt] : undefined,
    };
  }
  const free = (startAt: string, endAt: string) => ({
    cell: 'AVAILABLE',
    answer: '201',
    times: [startAt, endAt],
  });
  const refused = (code: string) => ({ cell: 'UNAVAILABLE', answer: code, times: undefined });

  it('a slot is sold until its very start', async () => {
    const date = '2027-03-11';
    // 18:00 in Vietnam is 11:00 UTC
    expect(await ask(moment(date, '17:59:59.999'), date, 1080, 1140)).toEqual(
      free('2027-03-11T11:00:00.000Z', '2027-03-11T12:00:00.000Z'),
    );
    expect(await ask(moment(date, '18:00:00.000'), date, 1080, 1140)).toEqual(
      refused('TIME_IN_PAST'),
    );
  });

  it('the last hour of a day ends at 24:00, the next midnight', async () => {
    const date = '2027-03-11';
    expect(await ask(moment(date, '22:59:59.999'), date, 1380, 1440)).toEqual(
      free('2027-03-11T16:00:00.000Z', '2027-03-11T17:00:00.000Z'),
    );
  });

  it('the day changes at midnight in Vietnam, not in UTC', async () => {
    const date = '2027-03-12';
    expect(await ask(moment('2027-03-11', '23:59:59.999'), date, 0, 60)).toEqual(
      free('2027-03-11T17:00:00.000Z', '2027-03-11T18:00:00.000Z'),
    );
    expect(await ask(moment(date, '00:00:00.000'), date, 0, 60)).toEqual(refused('TIME_IN_PAST'));
    // Midnight in UTC is 07:00 in Vietnam, where nothing special happens
    expect(await ask(moment(date, '07:00:00.000'), '2027-03-26', 1380, 1440)).toMatchObject({
      answer: '201',
    });
  });

  it('the 14th day opens at midnight and is open until 24:00', async () => {
    // Over the end of a month: 14 days after 20 February 2027 is 6 March
    expect(await ask(moment('2027-02-20', '00:00:00.000'), '2027-03-06', 1380, 1440)).toEqual(
      free('2027-03-06T16:00:00.000Z', '2027-03-06T17:00:00.000Z'),
    );
    expect(await ask(moment('2027-02-20', '23:59:59.999'), '2027-03-07', 0, 60)).toEqual(
      refused('TOO_FAR_AHEAD'),
    );
    expect(await ask(moment('2027-02-21', '00:00:00.000'), '2027-03-07', 0, 60)).toEqual(
      free('2027-03-06T17:00:00.000Z', '2027-03-06T18:00:00.000Z'),
    );
  });

  it('a hold is given up exactly 10 minutes after it was made', async () => {
    const start = moment('2027-03-11', '09:00:00.000');
    const first = await customerAt(start);
    const venue = await createVenue(app, ownerId, {});
    const range = {
      courtId: venue.courts[0]!.id,
      date: '2027-03-12',
      startMinute: 1080,
      endMinute: 1140,
    };
    const { body } = await book(app, first, range).expect(201);
    expect(body.holdExpiresAt).toBe('2027-03-11T02:10:00.000Z');

    const cellAndAnswer = async (now: Date) => {
      const second = await customerAt(now);
      const { slots } = (await gridOf(venue.id, range.date)).courts[0]!;
      const { status } = await book(app, second, range);
      return [slots.find((slot) => slot.startMinute === 1080)!.status, status];
    };
    expect(await cellAndAnswer(moment('2027-03-11', '09:09:59.999'))).toEqual(['HELD', 409]);
    expect(await cellAndAnswer(moment('2027-03-11', '09:10:00.000'))).toEqual(['AVAILABLE', 201]);
  });
});
