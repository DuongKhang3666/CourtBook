import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaClient } from '../../src/generated/prisma/client';
import { verifyPassword } from '../../src/modules/auth/passwords';
import { startPostgres } from '../../test/helpers/postgres';
import { ADMIN, CUSTOMERS, DEMO_PASSWORD, OWNERS, VENUES } from '../seed/demo-data';
import { demoIds } from '../seed/ids';
import { seedDemoData } from '../seed/seed';

// Each run writes about 2,500 rows, and slow machines need more than the default 5 seconds
jest.setTimeout(60_000);

describe('seed', () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;

  beforeAll(async () => {
    container = await startPostgres();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: container.getConnectionUri() }),
    });
  }, 180_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  beforeEach(
    () =>
      prisma.$executeRaw`TRUNCATE users, refresh_tokens, venues, venue_images, courts, price_rules,
      bookings, payments, payment_events`,
  );

  const run = (time: string) =>
    seedDemoData(prisma, { now: new Date(`${time}+07:00`), adminPassword: 'test-admin-password' });

  /** All rows of all tables. Password hashes differ every time, because each has a new salt. */
  const readAll = async () => ({
    users: await prisma.user.findMany({ omit: { passwordHash: true }, orderBy: { id: 'asc' } }),
    venues: await prisma.venue.findMany({ orderBy: { id: 'asc' } }),
    images: await prisma.venueImage.findMany({ orderBy: { id: 'asc' } }),
    courts: await prisma.court.findMany({ orderBy: { id: 'asc' } }),
    priceRules: await prisma.priceRule.findMany({ orderBy: { id: 'asc' } }),
    bookings: await prisma.booking.findMany({ orderBy: { id: 'asc' } }),
    payments: await prisma.payment.findMany({ orderBy: { id: 'asc' } }),
  });

  it('creates what section 11 of the spec asks for', async () => {
    await run('2026-12-24T10:00:00');

    const count = (role: 'ADMIN' | 'OWNER' | 'CUSTOMER') => prisma.user.count({ where: { role } });
    expect([await count('ADMIN'), await count('OWNER'), await count('CUSTOMER')]).toEqual([
      1, 2, 5,
    ]);

    const venues = await prisma.venue.findMany({ include: { courts: true, images: true } });
    const statuses = venues.map((venue) => venue.status).sort();
    expect(statuses).toEqual([...Array(4).fill('ACTIVE'), 'PENDING_APPROVAL', 'REJECTED']);
    for (const venue of venues) {
      expect(venue.courts.length).toBeGreaterThanOrEqual(3);
      expect(venue.courts.length).toBeLessThanOrEqual(5);
      expect(venue.images).toHaveLength(2);
    }
    const sports = venues
      .filter((venue) => venue.status === 'ACTIVE')
      .map((venue) => [...new Set(venue.courts.map((court) => court.sport))].sort().join('+'));
    expect(new Set(sports)).toEqual(new Set(['BADMINTON', 'PICKLEBALL', 'BADMINTON+PICKLEBALL']));
  });

  it('lets the demo accounts sign in, the admin only with its own password', async () => {
    await run('2026-12-24T10:00:00');
    const hashOf = async ({ email }: { email: string }) =>
      (await prisma.user.findUniqueOrThrow({ where: { email } })).passwordHash;

    expect(await verifyPassword(await hashOf(CUSTOMERS[0]), DEMO_PASSWORD)).toBe(true);
    expect(await verifyPassword(await hashOf(OWNERS[0]), DEMO_PASSWORD)).toBe(true);
    expect(await verifyPassword(await hashOf(ADMIN), 'test-admin-password')).toBe(true);
    expect(await verifyPassword(await hashOf(ADMIN), DEMO_PASSWORD)).toBe(false);
  });

  it('gives the same rows when it runs again on the same day', async () => {
    await run('2026-12-24T00:00:01');
    const first = await readAll();
    await run('2026-12-24T00:00:01');
    expect(await readAll()).toEqual(first);

    await run('2026-12-24T23:59:59');
    const last = await readAll();

    // Only the two bookings being paid right now follow the clock
    const withoutHeld = ({ bookings, payments, ...rest }: typeof first) => {
      const held = bookings.filter((booking) => booking.status === 'PENDING_PAYMENT');
      expect(held).toHaveLength(2);
      const heldIds = held.map((booking) => booking.id);
      return {
        ...rest,
        held: held.map(({ courtId, startAt, endAt, userId }) => [courtId, startAt, endAt, userId]),
        bookings: bookings.filter((booking) => !heldIds.includes(booking.id)),
        payments: payments.filter((payment) => !heldIds.includes(payment.bookingId)),
      };
    };
    expect(withoutHeld(last)).toEqual(withoutHeld(first));
  });

  it.each([
    ['a Saturday', '2026-12-26T10:00:00'],
    ['a Sunday just before midnight', '2026-12-27T23:59:59'],
    ['the last day of a year', '2026-12-31T23:59:59'],
    ['the first second of a year', '2027-01-01T00:00:00'],
    ['the last day of February', '2027-02-28T12:00:00'],
    ['a time when UTC is still on the day before', '2027-03-01T03:00:00'],
  ])('replaces the bookings of another day when it runs on %s', async (_case, time) => {
    await run('2026-12-24T10:00:00');
    const { bookings, skipped } = await run(time);

    expect(skipped).toBe(0);
    expect(await prisma.booking.count()).toBe(bookings.length);
    const today = new Date(`${time.slice(0, 10)}T00:00:00+07:00`).getTime();
    const { _min, _max } = await prisma.booking.aggregate({
      _min: { startAt: true },
      _max: { startAt: true },
    });
    const day = 24 * 60 * 60 * 1000;
    expect(Math.floor((_min.startAt!.getTime() - today) / day)).toBe(-30);
    expect(Math.floor((_max.startAt!.getTime() - today) / day)).toBe(7);
  });

  it('keeps everything it did not create', async () => {
    await run('2026-12-24T10:00:00');

    // A visitor with an account of their own, a venue of their own, and a booking on a demo court
    // at a time when the next seed wants a demo booking there
    const visitor = await prisma.user.create({
      data: {
        email: 'visitor@example.test',
        passwordHash: 'not-a-real-hash',
        fullName: 'Khách Thật',
        phone: '0900000000',
        role: 'OWNER',
      },
    });
    const ownVenue = await prisma.venue.create({
      data: {
        ownerId: visitor.id,
        name: 'Sân của tôi',
        slug: 'san-cua-toi',
        address: '1 Đường Thử',
        district: 'Quận 1',
        city: 'TP. Hồ Chí Minh',
        phone: '0900000000',
        openMinute: 300,
        closeMinute: 1320,
        courts: { create: { name: 'Sân 1', sport: 'BADMINTON' } },
      },
    });
    const replaced = await prisma.booking.findFirstOrThrow({
      where: { id: demoIds('booking'), status: 'CONFIRMED', source: 'WALK_IN' },
      orderBy: { startAt: 'desc' },
    });
    await prisma.booking.delete({ where: { id: replaced.id } });
    const makeBooking = (code: string, userId: string, startAt: Date, endAt: Date) =>
      prisma.booking.create({
        data: {
          code,
          courtId: replaced.courtId,
          userId,
          createdById: userId,
          source: 'ONLINE',
          status: 'CONFIRMED',
          startAt,
          endAt,
          totalAmount: 100_000,
          depositAmount: 30_000,
          payments: { create: { txnRef: `${code}-1`, amount: 30_000, status: 'SUCCESS' } },
        },
        include: { payments: true },
      });
    const own = await makeBooking('OWN-1', visitor.id, replaced.startAt, replaced.endAt);
    // Made while signed in as a demo customer, far away from the demo bookings
    const farAway = (time: string) => new Date(`2027-01-06T${time}:00+07:00`);
    const byDemoCustomer = await makeBooking(
      'OWN-2',
      CUSTOMERS[0].id,
      farAway('18:00'),
      farAway('19:00'),
    );

    const { skipped } = await run('2026-12-24T11:00:00');

    expect(skipped).toBe(1);
    expect(await prisma.booking.findUnique({ where: { id: replaced.id } })).toBeNull();
    for (const booking of [own, byDemoCustomer]) {
      expect(
        await prisma.booking.findUnique({ where: { id: booking.id }, include: { payments: true } }),
      ).toEqual(booking);
    }
    expect(await prisma.user.findUnique({ where: { id: visitor.id } })).toEqual(visitor);
    expect(
      await prisma.venue.findUnique({ where: { id: ownVenue.id }, include: { courts: true } }),
    ).toMatchObject({ name: 'Sân của tôi', courts: [{ name: 'Sân 1' }] });
  });

  it('undoes what visitors changed in the demo itself', async () => {
    await run('2026-12-24T10:00:00');
    const before = await readAll();

    const venueId = VENUES[0]!.id;
    const courtId = VENUES[0]!.courts[0]!.id;
    await prisma.venue.update({ where: { id: venueId }, data: { name: 'Đổi tên' } });
    await prisma.priceRule.deleteMany({ where: { courtId } });
    // Through the API, new prices get random ids
    await prisma.priceRule.create({
      data: {
        courtId,
        dayType: 'WEEKDAY',
        startMinute: 300,
        endMinute: 1380,
        pricePerHour: 2,
      },
    });
    const held = await prisma.booking.findFirstOrThrow({ where: { status: 'PENDING_PAYMENT' } });
    await prisma.booking.update({ where: { id: held.id }, data: { status: 'CONFIRMED' } });
    await prisma.payment.create({
      data: {
        bookingId: held.id,
        txnRef: 'VISITOR-1',
        amount: held.depositAmount,
        status: 'SUCCESS',
        events: { create: { rawPayload: {}, signatureValid: true, resultCode: '00' } },
      },
    });

    await run('2026-12-24T10:00:00');

    expect(await readAll()).toEqual(before);
  });

  it('changes nothing when it fails', async () => {
    // Somebody already signed up with the email of a demo account
    await prisma.user.create({
      data: {
        email: CUSTOMERS[4].email,
        passwordHash: 'not-a-real-hash',
        fullName: 'Khách Thật',
        phone: '0900000000',
        role: 'CUSTOMER',
      },
    });
    const before = await readAll();

    await expect(run('2026-12-24T10:00:00')).rejects.toThrow('email');
    expect(await readAll()).toEqual(before);
  });
});
