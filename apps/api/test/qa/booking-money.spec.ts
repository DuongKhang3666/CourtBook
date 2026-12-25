import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AvailabilityResponse, Booking, PriceRule, QuoteResponse } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { book, createCustomers, type Range } from '../booking/helpers';
import { allWeek, api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { randomFrom } from './random';

// The money of section 4, calculated a second time in a different way: in minutes instead of slots
// and with BigInt instead of numbers. Nothing here is imported from the pricing or booking code.

jest.setTimeout(240_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let ownerId: string;
let ownerCookie: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  await app.listen(0);
  prisma = app.get(PrismaService);
  ({ id: ownerId, cookie: ownerCookie } = await signUp(app, 'owner@example.test', 'OWNER'));
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

type Money = { totalAmount: number; depositAmount: number; payAtVenueAmount: number };

const weekdayInVietnam = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
});
const isWeekend = (date: string) =>
  ['Sat', 'Sun'].includes(weekdayInVietnam.format(new Date(`${date}T12:00:00+07:00`)));

/** Null when some minute of the range has no price. */
function moneyOf(rules: readonly PriceRule[], { date, startMinute, endMinute }: Range) {
  let covered = 0;
  // VND times 60: the price per hour, once for every minute. Never a fraction.
  let sixtieths = 0n;
  for (const rule of rules) {
    if ((rule.dayType === 'WEEKEND') !== isWeekend(date)) continue;
    const from = Math.max(rule.startMinute, startMinute);
    const minutes = Math.max(0, Math.min(rule.endMinute, endMinute) - from);
    covered += minutes;
    sixtieths += BigInt(minutes) * BigInt(rule.pricePerHour);
  }
  const length = endMinute - startMinute;
  if (covered < length) return null;
  if (sixtieths % 60n !== 0n) throw new Error('A price that is not a whole number of VND');
  const total = sixtieths / 60n;

  const isExpensive = sixtieths >= 150_000n * BigInt(length);
  const hundredths = total * (isExpensive ? 50n : 30n);
  // The first whole thousand that is not below the percentage
  let deposit = (hundredths / 100_000n) * 1_000n;
  if (deposit * 100n < hundredths) deposit += 1_000n;
  if (deposit > total) deposit = total;

  return {
    isExpensive,
    money: {
      totalAmount: Number(total),
      depositAmount: Number(deposit),
      payAtVenueAmount: Number(total - deposit),
    },
  };
}

const amountsOf = ({ totalAmount, depositAmount, payAtVenueAmount }: Money): Money => ({
  totalAmount,
  depositAmount,
  payAtVenueAmount,
});

/** Asks for the price everywhere a customer sees it, books, and returns what each place said. */
async function amountsEverywhere(range: Range, venueId: string) {
  const quote = (await api(app).post('bookings/quote').send(range).expect(200))
    .body as QuoteResponse;
  const grid = (await api(app).get(`venues/${venueId}/availability?date=${range.date}`).expect(200))
    .body as AvailabilityResponse;
  const cells = grid.courts
    .find((court) => court.id === range.courtId)!
    .slots.filter(({ startMinute }) => startMinute >= range.startMinute)
    .slice(0, (range.endMinute - range.startMinute) / 30);

  const [customer] = await createCustomers(app, 1);
  const booked = (await book(app, customer!, range).expect(201)).body as Booking;
  const detail = (await api(app, customer!.cookie).get(`bookings/${booked.id}`).expect(200)).body;
  const list = (await api(app, customer!.cookie).get('me/bookings?tab=UPCOMING').expect(200)).body;
  const [row] = await prisma.$queryRaw<Money[]>`
    SELECT total_amount AS "totalAmount", deposit_amount AS "depositAmount",
           total_amount - deposit_amount AS "payAtVenueAmount"
    FROM bookings WHERE id = ${booked.id}::uuid`;

  return {
    places: {
      quote: amountsOf(quote),
      booked: amountsOf(booked),
      detail: amountsOf(detail),
      list: amountsOf(list.items[0]),
      database: row,
    },
    cells: cells.map(({ startMinute, price }) => ({ startMinute, price })),
    quotedSlots: quote.slots,
  };
}

/** The same hours at the counter: nothing is paid in advance. Leaves them free again. */
async function amountsAtCounter({ courtId, ...range }: Range) {
  const owner = api(app, ownerCookie);
  const path = `owner/courts/${courtId}/walk-ins`;
  const quote = (await owner.post(`${path}/quote`).send(range).expect(200)).body as QuoteResponse;
  const walkIn = { ...range, customerName: 'Anh Tư' };
  const booked = (await owner.post(path).send(walkIn).expect(201)).body;
  await owner.post(`bookings/${booked.id}/cancel`).expect(200);
  return { quote: amountsOf(quote), booked: amountsOf(booked), slots: quote.slots };
}
const atCounter = ({ totalAmount }: Money, slots: QuoteResponse['slots']) => {
  const money = { totalAmount, depositAmount: 0, payAtVenueAmount: totalAmount };
  return { quote: money, booked: money, slots };
};

const inAllPlaces = (money: Money) => ({
  quote: money,
  booked: money,
  detail: money,
  list: money,
  database: money,
});

const HOUR = 60;
const at = (hours: number) => hours * HOUR;

// Worked out by hand from section 4, so that a mistake in the calculation above shows as well
it.each<[string, [until: number, price: number][], [number, number], Money]>([
  [
    'the example of the spec',
    [
      [at(17), 80_000],
      [at(22), 120_000],
    ],
    [at(16.5), at(18)],
    { totalAmount: 160_000, depositAmount: 48_000, payAtVenueAmount: 112_000 },
  ],
  [
    'exactly 150.000 per hour: half',
    [[at(22), 150_000]],
    [at(18), at(19)],
    { totalAmount: 150_000, depositAmount: 75_000, payAtVenueAmount: 75_000 },
  ],
  [
    '2 dong less per hour: 30%, rounded up from 44.999,4',
    [[at(22), 149_998]],
    [at(18), at(19)],
    { totalAmount: 149_998, depositAmount: 45_000, payAtVenueAmount: 104_998 },
  ],
  [
    'two prices with an average of exactly 150.000',
    [
      [at(19), 100_000],
      [at(22), 200_000],
    ],
    [at(18), at(20)],
    { totalAmount: 300_000, depositAmount: 150_000, payAtVenueAmount: 150_000 },
  ],
  [
    'two prices with an average of 149.999',
    [
      [at(19), 100_000],
      [at(22), 199_998],
    ],
    [at(18), at(20)],
    { totalAmount: 299_998, depositAmount: 90_000, payAtVenueAmount: 209_998 },
  ],
  [
    'a total of 150.000 is not a price of 150.000 per hour',
    [[at(22), 100_000]],
    [at(18), at(19.5)],
    { totalAmount: 150_000, depositAmount: 45_000, payAtVenueAmount: 105_000 },
  ],
  [
    'half of 225.000, rounded up from 112.500',
    [[at(22), 150_000]],
    [at(18), at(19.5)],
    { totalAmount: 225_000, depositAmount: 113_000, payAtVenueAmount: 112_000 },
  ],
  [
    'one dong over a whole thousand costs the next thousand',
    [[at(22), 3_334]], // 30% is 1.000,2
    [at(18), at(19)],
    { totalAmount: 3_334, depositAmount: 2_000, payAtVenueAmount: 1_334 },
  ],
  [
    'never more than the total',
    [[at(22), 2]],
    [at(18), at(19)],
    { totalAmount: 2, depositAmount: 2, payAtVenueAmount: 0 },
  ],
  [
    'the highest price for 4 hours fits in the database',
    [[at(22), 500_000_000]],
    [at(18), at(22)],
    { totalAmount: 2_000_000_000, depositAmount: 1_000_000_000, payAtVenueAmount: 1_000_000_000 },
  ],
])('charges by hand-made examples: %s', async (_name, prices, [startMinute, endMinute], money) => {
  let from = at(6);
  const rules = prices.flatMap(([until, price]) => {
    const part = allWeek(from, until, price);
    from = until;
    return part;
  });
  const venue = await createVenue(app, ownerId, {
    openMinute: at(6),
    closeMinute: at(22),
    courts: [{ rules }],
  });
  const range = { courtId: venue.courts[0]!.id, date: dateIn(1), startMinute, endMinute };

  const counter = await amountsAtCounter(range);
  const { places, quotedSlots } = await amountsEverywhere(range, venue.id);
  expect(places).toEqual(inAllPlaces(money));
  expect(counter).toEqual(atCounter(money, quotedSlots));
  expect(moneyOf(rules, range)?.money).toEqual(money);
});

it('charges 300 random bookings the same in the quote, the grid and the database', async () => {
  const random = randomFrom(20_261_225);
  const randomPrice = (isTiny: boolean) => {
    if (isTiny) return 2 + 2 * random(400); // so cheap that the deposit is the whole total
    switch (random(4)) {
      case 0:
        return 149_990 + 2 * random(11); // both sides of the threshold
      case 1:
        return 2 + 2 * random(5_000); // rounding changes the deposit a lot
      case 2:
        return 2 * (1 + random(250_000_000));
      default:
        return 1_000 * (40 + 2 * random(140));
    }
  };
  /** A whole day cut into pieces of 30 minutes to 3 hours, sometimes with a hole. */
  const randomRules = (isTiny: boolean) =>
    (['WEEKDAY', 'WEEKEND'] as const).flatMap((dayType) => {
      const rules: PriceRule[] = [];
      for (let startMinute = 0; startMinute < 1440;) {
        const endMinute = Math.min(1440, startMinute + 30 * (1 + random(6)));
        if (random(12) > 0) {
          rules.push({ dayType, startMinute, endMinute, pricePerHour: randomPrice(isTiny) });
        }
        startMinute = endMinute;
      }
      return rules;
    });

  const seen = { cheap: 0, expensive: 0, noPrice: 0, capped: 0, weekend: 0, untilMidnight: 0 };
  for (let round = 0; round < 60; round++) {
    const rules = randomRules(round % 10 === 0);
    const venue = await createVenue(app, ownerId, {
      openMinute: 0,
      closeMinute: 1440,
      courts: [{ rules }],
    });
    for (let tries = 0; tries < 5; tries++) {
      const length = 30 * (2 + random(7));
      // One booking per day of the court, so that they never meet. Often the last hours of a day.
      const startMinute = random(5) === 0 ? 1440 - length : 30 * random((1440 - length) / 30 + 1);
      const range = {
        courtId: venue.courts[0]!.id,
        date: dateIn(1 + ((round + tries * 3) % 14)),
        startMinute,
        endMinute: startMinute + length,
      };
      const expected = moneyOf(rules, range);
      const where = JSON.stringify({ round, tries, range });

      if (!expected) {
        seen.noPrice++;
        const refusal = await api(app).post('bookings/quote').send(range);
        expect({ where, code: refusal.body.code }).toEqual({ where, code: 'PRICE_NOT_SET' });
        const [customer] = await createCustomers(app, 1);
        const booked = await book(app, customer!, range);
        expect({ where, code: booked.body.code }).toEqual({ where, code: 'PRICE_NOT_SET' });
        const { courtId, ...hours } = range;
        const counter = await api(app, ownerCookie)
          .post(`owner/courts/${courtId}/walk-ins/quote`)
          .send(hours);
        expect({ where, code: counter.body.code }).toEqual({ where, code: 'PRICE_NOT_SET' });
        continue;
      }
      const counter = await amountsAtCounter(range);
      const { places, cells, quotedSlots } = await amountsEverywhere(range, venue.id);
      expect({ where, counter }).toEqual({
        where,
        counter: atCounter(expected.money, quotedSlots),
      });
      expect({ where, places }).toEqual({ where, places: inAllPlaces(expected.money) });
      expect({ where, cells }).toEqual({ where, cells: quotedSlots });
      expect(cells.reduce((sum, { price }) => sum + price!, 0)).toBe(expected.money.totalAmount);

      seen[expected.isExpensive ? 'expensive' : 'cheap']++;
      if (expected.money.depositAmount === expected.money.totalAmount) seen.capped++;
      if (isWeekend(range.date)) seen.weekend++;
      if (range.endMinute === 1440) seen.untilMidnight++;
    }
  }
  // Every kind of booking was really among them
  for (const [kind, count] of Object.entries(seen)) {
    expect({ kind, enough: count >= 5 }).toEqual({ kind, enough: true });
  }
});
