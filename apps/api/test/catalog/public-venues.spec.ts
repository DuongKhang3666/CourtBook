import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PrismaClient } from '../../src/generated/prisma/client';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import { VenuesService } from '../../src/modules/venues/venues.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { allWeek, api, createBooking, createVenue, dateIn, signUp, type TestApp } from './helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let ownerId: string;
let customerId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  ownerId = (await signUp(app, 'owner@example.test', 'OWNER')).id;
  customerId = (await signUp(app, 'customer@example.test', 'CUSTOMER')).id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Each test starts without venues. */
beforeEach(async () => {
  const prisma = app.get(PrismaService);
  await prisma.booking.deleteMany();
  await prisma.court.deleteMany();
  await prisma.venue.deleteMany();
});

const tomorrow = dateIn(1);

const search = async (query: Record<string, string | number> = {}) =>
  (await api(app).get('venues').query(query).expect(200)).body;
const names = (body: { items: { name: string }[] }) => body.items.map((item) => item.name);

/** The service directly, to choose what time it is. */
const searchAt = (now: Date, date: string) =>
  app.get(VenuesService).list({ page: 1, limit: 20, date }, now);

describe('what visitors may see', () => {
  it('lists only ACTIVE venues, everywhere', async () => {
    await createVenue(app, ownerId, { name: 'Open', district: 'Quận 1' });
    for (const status of ['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED'] as const) {
      const hidden = await createVenue(app, ownerId, {
        name: status,
        district: `District ${status}`,
        status,
        rejectionReason: status === 'REJECTED' ? 'Thiếu ảnh' : null,
      });
      await api(app).get(`venues/${hidden.slug}`).expect(404);
    }

    expect(names(await search())).toEqual(['Open']);
    expect(names(await search({ date: tomorrow }))).toEqual(['Open']);
    expect((await api(app).get('venues/districts').expect(200)).body).toEqual({
      items: ['Quận 1'],
    });
  });

  it('shows only active courts and nothing about the owner', async () => {
    const venue = await createVenue(app, ownerId, {
      courts: [{}, { sport: 'PICKLEBALL', isActive: false, rules: allWeek(1020, 1260, 10_000) }],
    });

    const detail = (await api(app).get(`venues/${venue.slug}`).expect(200)).body;
    const [card] = (await search()).items;

    expect(detail.courts).toEqual([{ id: venue.courts[0]!.id, name: 'Sân 1', sport: 'BADMINTON' }]);
    // The switched off court brings neither its sport nor its cheap price
    expect(card).toMatchObject({ sports: ['BADMINTON'], priceFrom: 100_000, nextSlots: [] });
    for (const body of [detail, card]) {
      expect(JSON.stringify(body)).not.toContain(ownerId);
      expect(body).not.toHaveProperty('status');
    }
  });

  it('answers 404 to an unknown slug', async () => {
    const response = await api(app).get('venues/no-such-place').expect(404);
    expect(response.body.code).toBe('NOT_FOUND');
  });

  it('sorts courts by their number and images by their order', async () => {
    const venue = await createVenue(app, ownerId, {
      courts: [{ name: 'Sân 10' }, { name: 'Sân 2' }],
      images: {
        create: [
          { url: 'https://example.test/b.jpg', sortOrder: 1 },
          { url: 'https://example.test/a.jpg', sortOrder: 0 },
        ],
      },
    });

    const detail = (await api(app).get(`venues/${venue.slug}`).expect(200)).body;

    expect(detail.courts.map((court: { name: string }) => court.name)).toEqual(['Sân 2', 'Sân 10']);
    expect(detail.imageUrls).toEqual(['https://example.test/a.jpg', 'https://example.test/b.jpg']);
    expect((await search()).items[0].coverImageUrl).toBe('https://example.test/a.jpg');
  });
});

describe('search', () => {
  it('finds a name whatever the case and the Vietnamese marks', async () => {
    await createVenue(app, ownerId, { name: 'Sân Cầu Giấy' });
    await createVenue(app, ownerId, { name: 'Đống Đa Arena' });

    for (const q of ['cau giay', 'CẦU GIẤY', 'Giấy', 'cầu giấy'.normalize('NFD')]) {
      expect(names(await search({ q }))).toEqual(['Sân Cầu Giấy']);
    }
    expect(names(await search({ q: 'dong da' }))).toEqual(['Đống Đa Arena']);
  });

  it('treats % and _ as ordinary characters', async () => {
    await createVenue(app, ownerId, { name: 'Sân 100% vui' });
    await createVenue(app, ownerId, { name: 'Sân A_B' });
    await createVenue(app, ownerId, { name: 'Sân AXB' });

    expect(names(await search({ q: '%' }))).toEqual(['Sân 100% vui']);
    expect(names(await search({ q: 'a_b' }))).toEqual(['Sân A_B']);
    expect(names(await search({ q: '_' }))).toEqual(['Sân A_B']);
  });

  it('filters by district and sport, and prices the chosen sport', async () => {
    await createVenue(app, ownerId, {
      name: 'Both',
      district: 'Quận 1',
      courts: [
        { rules: allWeek(1020, 1260, 80_000) },
        { sport: 'PICKLEBALL', rules: allWeek(1020, 1260, 200_000) },
      ],
    });
    await createVenue(app, ownerId, { name: 'Badminton only', district: 'Quận 3' });

    expect(names(await search({ district: 'Quận 3' }))).toEqual(['Badminton only']);
    const pickleball = await search({ sport: 'PICKLEBALL' });
    expect(pickleball.items).toMatchObject([
      { name: 'Both', priceFrom: 200_000, sports: ['BADMINTON', 'PICKLEBALL'] },
    ]);
    expect(pickleball.total).toBe(1);
  });

  it('finds nothing when the text is only tone marks', async () => {
    await createVenue(app, ownerId);
    // Combining acute and grave accents: nothing is left of them without the marks
    const q = '\u0301\u0300';

    expect(await search({ q })).toMatchObject({ items: [], total: 0 });
    expect(await search({ q, date: tomorrow })).toMatchObject({ items: [], total: 0 });
    // Spaces alone are trimmed away by the contract: that is no search at all
    expect((await search({ q: '   ' })).total).toBe(1);
  });

  it('rejects a date that does not exist', async () => {
    await api(app).get('venues?date=2027-02-30').expect(400);
  });
});

describe('search by date', () => {
  it('lists the 3 earliest start times with 1 free hour on one court', async () => {
    const venue = await createVenue(app, ownerId, { courts: [{}, {}] });
    const [first, second] = venue.courts;
    await createBooking(app, { courtId: first!.id, userId: customerId }, tomorrow, 1020, 1140);
    await createBooking(app, { courtId: second!.id, userId: customerId }, tomorrow, 1080, 1200);

    const [card] = (await search({ date: tomorrow })).items;

    expect(card.nextSlots).toEqual([
      { courtId: second!.id, sport: 'BADMINTON', startMinute: 1020 },
      { courtId: first!.id, sport: 'BADMINTON', startMinute: 1140 },
      { courtId: first!.id, sport: 'BADMINTON', startMinute: 1170 },
    ]);
  });

  it('applies the sport filter to the start times', async () => {
    const venue = await createVenue(app, ownerId, {
      courts: [{}, { sport: 'PICKLEBALL', rules: allWeek(1140, 1260, 100_000) }],
    });

    const [card] = (await search({ date: tomorrow, sport: 'PICKLEBALL' })).items;

    expect(card.nextSlots.map((slot: { courtId: string }) => slot.courtId)).toEqual(
      Array(3).fill(venue.courts[1]!.id),
    );
    expect(card.nextSlots[0].startMinute).toBe(1140);
  });

  it('says which sport the free court of each start time has', async () => {
    const venue = await createVenue(app, ownerId, {
      courts: [
        { rules: allWeek(1080, 1260, 100_000) },
        { sport: 'PICKLEBALL', rules: allWeek(1020, 1260, 100_000) },
      ],
    });
    const [badminton, pickleball] = venue.courts;

    const [card] = (await search({ date: tomorrow })).items;

    // At 18:00 both sports are free: the first court is named
    expect(card.nextSlots).toEqual([
      { courtId: pickleball!.id, sport: 'PICKLEBALL', startMinute: 1020 },
      { courtId: pickleball!.id, sport: 'PICKLEBALL', startMinute: 1050 },
      { courtId: badminton!.id, sport: 'BADMINTON', startMinute: 1080 },
    ]);
  });

  it('leaves out a venue without a free hour, even with half hours on two courts', async () => {
    const venue = await createVenue(app, ownerId, { courts: [{}, {}] });
    for (const court of venue.courts) {
      const ids = { courtId: court.id, userId: customerId };
      await createBooking(app, ids, tomorrow, 1050, 1260);
    }

    expect(await search({ date: tomorrow })).toMatchObject({ items: [], total: 0 });
    expect((await search()).total).toBe(1);
  });

  it('counts a live hold but not an expired one', async () => {
    const venue = await createVenue(app, ownerId);
    const hold = await createBooking(
      app,
      { courtId: venue.courts[0]!.id, userId: customerId },
      tomorrow,
      1020,
      1260,
      { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(Date.now() + 600_000) },
    );
    expect((await search({ date: tomorrow })).total).toBe(0);

    // The cleanup job has not run: the row still says PENDING_PAYMENT
    await app.get(PrismaService).booking.update({
      where: { id: hold.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });

    expect((await search({ date: tomorrow })).total).toBe(1);
  });

  it('leaves out hours without a price', async () => {
    await createVenue(app, ownerId, { courts: [{ rules: allWeek(1140, 1260, 100_000) }] });
    await createVenue(app, ownerId, { courts: [{ rules: [] }] });

    const body = await search({ date: tomorrow });

    expect(body.total).toBe(1);
    expect(
      body.items[0].nextSlots.map((slot: { startMinute: number }) => slot.startMinute),
    ).toEqual([1140, 1170, 1200]);
  });

  it('uses the weekend prices on Saturday and Sunday only', async () => {
    await createVenue(app, ownerId, {
      courts: [{ rules: allWeek(1020, 1260, 100_000).filter((r) => r.dayType === 'WEEKEND') }],
    });
    const now = new Date('2027-01-11T00:00:00Z'); // Monday

    expect((await searchAt(now, '2027-01-15')).total).toBe(0); // Friday
    expect((await searchAt(now, '2027-01-16')).total).toBe(1); // Saturday
    expect((await searchAt(now, '2027-01-17')).total).toBe(1); // Sunday
    expect((await searchAt(now, '2027-01-18')).total).toBe(0); // Monday
  });

  it('offers only start times that are still ahead today', async () => {
    await createVenue(app, ownerId);

    const at1745 = await searchAt(instantOf('2027-01-15', 1065), '2027-01-15');
    expect(at1745.items[0]!.nextSlots.map((slot) => slot.startMinute)).toEqual([1080, 1110, 1140]);

    // At 20:30 less than 1 hour is left
    expect((await searchAt(instantOf('2027-01-15', 1230), '2027-01-15')).total).toBe(0);
  });

  it('takes "today" from Vietnam when UTC is still on the day before', async () => {
    const venue = await createVenue(app, ownerId, {
      openMinute: 0,
      closeMinute: 1440,
      courts: [{ rules: allWeek(0, 1440, 100_000) }],
    });
    // Booked from 00:30 to 02:00 on the 16th, which is still the 15th in UTC
    await createBooking(
      app,
      { courtId: venue.courts[0]!.id, userId: customerId },
      '2027-01-16',
      30,
      120,
    );
    // 00:10 on the 16th in Vietnam, 17:10 on the 15th in UTC
    const now = new Date('2027-01-15T17:10:00Z');

    expect((await searchAt(now, '2027-01-15')).total).toBe(0);
    expect(
      (await searchAt(now, '2027-01-16')).items[0]!.nextSlots.map((slot) => slot.startMinute),
    ).toEqual([120, 150, 180]);
  });

  it('finds nothing in the past or more than 14 days ahead', async () => {
    await createVenue(app, ownerId);

    expect((await search({ date: dateIn(-1) })).total).toBe(0);
    expect((await search({ date: dateIn(15) })).total).toBe(0);
    expect((await search({ date: dateIn(14) })).total).toBe(1);
  });
});

describe('price from', () => {
  const rule = (
    dayType: 'WEEKDAY' | 'WEEKEND',
    startMinute: number,
    endMinute: number,
    pricePerHour: number,
  ) => ({ dayType, startMinute, endMinute, pricePerHour });
  // The venue is open 17:00-21:00
  const rules = [
    rule('WEEKDAY', 360, 1020, 10_000), // ends at opening time
    rule('WEEKDAY', 1020, 1260, 100_000),
    rule('WEEKDAY', 1260, 1320, 20_000), // starts at closing time
    rule('WEEKEND', 960, 1050, 40_000), // only half an hour of it is open
    rule('WEEKEND', 1050, 1260, 200_000),
  ];
  const monday = new Date('2027-01-11T00:00:00Z');
  const priceOn = async (date: string) => (await searchAt(monday, date)).items[0]!.priceFrom;

  it('ignores hours when the venue is closed', async () => {
    await createVenue(app, ownerId, { courts: [{ rules }] });

    expect((await search()).items[0].priceFrom).toBe(40_000);
  });

  it('takes only the day type of the searched date', async () => {
    await createVenue(app, ownerId, { courts: [{ rules }] });

    expect(await priceOn('2027-01-15')).toBe(100_000); // Friday
    expect(await priceOn('2027-01-16')).toBe(40_000); // Saturday
  });

  it('has no price when every rule is outside the opening hours', async () => {
    await createVenue(app, ownerId, { courts: [{ rules: [rule('WEEKDAY', 360, 1020, 10_000)] }] });

    expect((await search()).items[0].priceFrom).toBeNull();
  });
});

describe('pages', () => {
  it('counts and cuts the pages after filtering by free hours', async () => {
    // Same name on purpose: the order must still be fixed
    for (let index = 0; index < 7; index++) {
      const venue = await createVenue(app, ownerId, { name: 'Same name' });
      if (index % 3 === 0) {
        const ids = { courtId: venue.courts[0]!.id, userId: customerId };
        await createBooking(app, ids, tomorrow, 1020, 1260);
      }
    }

    const pages = [];
    for (const page of [1, 2, 3]) pages.push(await search({ date: tomorrow, limit: 2, page }));

    expect(pages.map((body) => [body.total, body.items.length])).toEqual([
      [4, 2],
      [4, 2],
      [4, 0],
    ]);
    const ids = pages.flatMap((body) => body.items.map((item: { id: string }) => item.id));
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual([...ids].sort());
    expect((await search({ limit: 3, page: 3 })).total).toBe(7);
  });

  it('runs the same number of queries for 2 venues as for 12', async () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: container.getConnectionUri() }),
      log: [{ emit: 'event', level: 'query' }],
    });
    let queries = 0;
    client.$on('query', () => queries++);
    const service = new VenuesService(client as unknown as PrismaService);
    const count = async (date?: string) => {
      queries = 0;
      await service.list({ page: 1, limit: 20, date });
      return queries;
    };
    const addVenues = async (howMany: number) => {
      for (let index = 0; index < howMany; index++) {
        const venue = await createVenue(app, ownerId, { courts: [{}, {}] });
        const ids = { courtId: venue.courts[0]!.id, userId: customerId };
        await createBooking(app, ids, tomorrow, 1020, 1080);
      }
    };

    try {
      await addVenues(2);
      const small = [await count(), await count(tomorrow)];
      await addVenues(10);
      const large = [await count(), await count(tomorrow)];

      console.log(`Queries for the venue list [without date, with date]: ${large.join(', ')}`);
      expect(large).toEqual(small);
    } finally {
      await client.$disconnect();
    }
  });
});
