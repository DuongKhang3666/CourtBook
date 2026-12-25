import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { type Prisma, PrismaClient } from '../../src/generated/prisma/client';
import { startPostgres } from '../../test/helpers/postgres';

// PostgreSQL error codes
const EXCLUSION_VIOLATION = '23P01';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const RESTRICT_VIOLATION = '23001';
const DEADLOCK = '40P01';

/**
 * For transactions that compete with each other. By default Prisma gives up with P2028 when a
 * transaction gets no connection within 2 seconds, or is not done 5 seconds after it started.
 * On a busy machine that hides the PostgreSQL error the test is about.
 */
const PATIENT = { maxWait: 30_000, timeout: 30_000 };

interface PrismaPgError {
  code?: string;
  meta?: { driverAdapterError?: { cause?: { originalCode?: string; originalMessage?: string } } };
}

/** What PostgreSQL said, from the error thrown by Prisma 7 with the pg adapter. */
function postgresError(error: unknown) {
  const { code, meta } = (error ?? {}) as PrismaPgError;
  const cause = meta?.driverAdapterError?.cause;
  // Falls back to the code of Prisma, so that a failed test says P2028 instead of undefined
  return { code: cause?.originalCode ?? code, message: cause?.originalMessage };
}

const errorCodes = (results: PromiseSettledResult<unknown>[]) =>
  results
    .filter((result) => result.status === 'rejected')
    .map((result) => postgresError(result.reason).code);

/** Expects the query to be refused with this code, by the constraint with this name. */
async function expectRefused(query: Promise<unknown>, code: string, constraint = '') {
  const error = await query.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(postgresError(error)).toEqual({ code, message: expect.stringContaining(constraint) });
}

describe('database constraints', () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let customerId: string;
  let ownerId: string;
  let venueId: string;
  let courtId: string;
  let sequence = 0;

  beforeAll(async () => {
    container = await startPostgres();
    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: container.getConnectionUri(),
        // Enough connections for the 100 inserts below to really compete with each other
        max: 50,
        // PostgreSQL waits 1 second before it looks for a deadlock. Tests do not need to wait.
        options: '-c deadlock_timeout=10ms',
      }),
    });
    customerId = (await prisma.user.create({ data: userData('CUSTOMER') })).id;
    ownerId = (await prisma.user.create({ data: userData('OWNER') })).id;
    venueId = (await prisma.venue.create({ data: venueData() })).id;
  }, 180_000);

  // A new court per test: bookings of one test can never clash with those of another
  beforeEach(async () => {
    courtId = await createCourt();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  const userData = (role: 'CUSTOMER' | 'OWNER') => ({
    email: `user${++sequence}@example.test`,
    passwordHash: 'not-a-real-hash',
    fullName: 'Test User',
    phone: '0900000000',
    role,
  });

  const venueData = () => ({
    ownerId,
    name: 'Test Venue',
    slug: `venue-${++sequence}`,
    address: '1 Test Street',
    district: 'Test District',
    city: 'Test City',
    phone: '0900000000',
    openMinute: 300,
    closeMinute: 1320,
  });

  const createCourt = async () =>
    (await prisma.court.create({ data: { venueId, name: 'Court 1', sport: 'BADMINTON' } })).id;

  const at = (time: string) => new Date(`2027-01-15T${time}:00+07:00`);

  const book = (
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
    client: Prisma.TransactionClient = prisma,
  ) =>
    client.booking.create({
      data: {
        code: `TEST-${++sequence}`,
        courtId,
        userId: customerId,
        createdById: customerId,
        source: 'ONLINE',
        status: 'CONFIRMED',
        startAt: at(start),
        endAt: at(end),
        totalAmount: 100_000,
        depositAmount: 30_000,
        ...overrides,
      },
    });

  describe('bookings_no_overlap', () => {
    it.each([
      ['the same time', '18:00', '20:00'],
      ['the end of it', '19:00', '21:00'],
      ['the start of it', '17:00', '18:30'],
      ['a part inside it', '18:30', '19:30'],
      ['all of it and more', '17:00', '21:00'],
    ])('refuses a booking that covers %s', async (_case, start, end) => {
      await book('18:00', '20:00');

      await expectRefused(book(start, end), EXCLUSION_VIOLATION, 'bookings_no_overlap');
    });

    it('accepts 18:00-19:00 and 19:00-20:00', async () => {
      await book('18:00', '19:00');
      await book('19:00', '20:00');

      expect(await prisma.booking.count({ where: { courtId } })).toBe(2);
    });

    it('accepts the same time on another court', async () => {
      await book('18:00', '19:00');
      await book('18:00', '19:00', { courtId: await createCourt() });
    });

    it.each(['CANCELLED', 'EXPIRED'] as const)('%s bookings free the slot', async (status) => {
      await book('18:00', '19:00', { status });
      await book('18:00', '19:00');
    });

    it.each(['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] as const)(
      '%s bookings keep the slot',
      async (status) => {
        await book('18:00', '19:00', { status, holdExpiresAt: at('17:00') });

        await expectRefused(book('18:00', '19:00'), EXCLUSION_VIOLATION, 'bookings_no_overlap');
      },
    );

    it('refuses to confirm an expired booking when its time was taken meanwhile', async () => {
      const late = await book('18:00', '19:00', { status: 'EXPIRED' });
      await book('18:30', '19:30');

      await expectRefused(
        prisma.booking.update({ where: { id: late.id }, data: { status: 'CONFIRMED' } }),
        EXCLUSION_VIOLATION,
        'bookings_no_overlap',
      );
    });

    it('confirms an expired booking when its time is still free', async () => {
      const late = await book('18:00', '19:00', { status: 'EXPIRED' });

      await prisma.booking.update({ where: { id: late.id }, data: { status: 'CONFIRMED' } });
    });

    it('lets exactly 1 of 100 simultaneous inserts win', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 100 }, () => book('18:00', '19:00')),
      );

      expect(await prisma.booking.count({ where: { courtId } })).toBe(1);
      // Two inserts can also wait for each other, then PostgreSQL stops one with a deadlock error
      const codes = errorCodes(results);
      expect(codes).toHaveLength(99);
      expect([EXCLUSION_VIOLATION, DEADLOCK]).toEqual(expect.arrayContaining(codes));
    }, 60_000);

    // The way to create bookings in the API. Requests for one court queue up, so there is no
    // deadlock. The constraint still decides, the lock only makes the losers fail quickly.
    it('has no deadlocks when each transaction locks the court first', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 100 }, () =>
          prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;
            await book('18:00', '19:00', {}, tx);
          }, PATIENT),
        ),
      );

      expect(await prisma.booking.count({ where: { courtId } })).toBe(1);
      expect(errorCodes(results)).toEqual(Array(99).fill(EXCLUSION_VIOLATION));
    }, 60_000);
  });

  describe('checks on bookings', () => {
    it.each<[string, string, string, Partial<Prisma.BookingUncheckedCreateInput>]>([
      ['bookings_time_valid', '19:00', '19:00', {}],
      ['bookings_time_valid', '19:00', '18:00', {}],
      ['bookings_amount_valid', '18:00', '19:00', { totalAmount: -2 }],
      ['bookings_deposit_valid', '18:00', '19:00', { depositAmount: 100_001 }],
      ['bookings_deposit_online_only', '18:00', '19:00', { depositAmount: 0 }],
      ['bookings_deposit_online_only', '18:00', '19:00', { source: 'WALK_IN' }],
      ['bookings_deposit_online_only', '18:00', '19:00', { source: 'BLOCK' }],
      ['bookings_online_has_user', '18:00', '19:00', { userId: null }],
      ['bookings_pending_has_hold', '18:00', '19:00', { status: 'PENDING_PAYMENT' }],
      ['bookings_half_hour', '18:15', '19:30', {}],
      ['bookings_half_hour', '18:00', '19:10', {}],
    ])('%s refuses %s-%s %j', async (constraint, start, end, overrides) => {
      await expectRefused(book(start, end, overrides), CHECK_VIOLATION, constraint);
    });

    it.each(['WALK_IN', 'BLOCK'] as const)(
      'accepts %s without a customer and deposit',
      async (source) => {
        await book('18:00', '19:00', {
          source,
          depositAmount: 0,
          userId: null,
          createdById: ownerId,
        });
      },
    );

    it('bookings_cancelled_by_valid needs a time for whoever cancelled, but not the reverse', async () => {
      const cancelled = { status: 'CANCELLED', cancelledById: customerId } as const;

      await expectRefused(
        book('18:00', '19:00', cancelled),
        CHECK_VIOLATION,
        'bookings_cancelled_by_valid',
      );
      await book('18:00', '19:00', { ...cancelled, cancelledAt: at('12:00') });
      // Bookings from before the column existed
      await book('18:00', '19:00', { status: 'CANCELLED', cancelledAt: at('12:00') });
    });

    it('payments_refunded_by_valid needs a time for whoever refunded, but not the reverse', async () => {
      const { id: bookingId } = await book('18:00', '19:00');
      const refund = (data: Partial<Prisma.PaymentUncheckedCreateInput>) =>
        prisma.payment.create({
          data: {
            bookingId,
            txnRef: `REFUND-${++sequence}`,
            amount: 30_000,
            refundAmount: 30_000,
            status: 'REFUNDED',
            ...data,
          },
        });

      await expectRefused(
        refund({ refundedById: ownerId }),
        CHECK_VIOLATION,
        'payments_refunded_by_valid',
      );
      await refund({ refundedById: ownerId, refundedAt: at('12:00') });
      await refund({ refundedAt: at('12:00') });
    });

    it('accepts a deposit equal to the total', async () => {
      await book('18:00', '19:00', { totalAmount: 500, depositAmount: 500 });
    });
  });

  it('users_email_lowercase refuses uppercase letters', async () => {
    await expectRefused(
      prisma.user.create({ data: { ...userData('CUSTOMER'), email: 'Mixed@example.test' } }),
      CHECK_VIOLATION,
      'users_email_lowercase',
    );
  });

  describe('checks on venues', () => {
    it.each<[string, Partial<Prisma.VenueUncheckedCreateInput>]>([
      ['venues_minutes_valid', { openMinute: -30 }],
      ['venues_minutes_valid', { closeMinute: 1470 }],
      ['venues_minutes_valid', { openMinute: 600, closeMinute: 600 }],
      ['venues_minutes_half_hour', { openMinute: 315 }],
      ['venues_minutes_half_hour', { closeMinute: 1315 }],
      ['venues_rejected_has_reason', { status: 'REJECTED' }],
    ])('%s refuses %j', async (constraint, overrides) => {
      await expectRefused(
        prisma.venue.create({ data: { ...venueData(), ...overrides } }),
        CHECK_VIOLATION,
        constraint,
      );
    });

    it('accepts a venue that is open from 0:00 to 24:00', async () => {
      await prisma.venue.create({ data: { ...venueData(), openMinute: 0, closeMinute: 1440 } });
    });
  });

  describe('price_rules', () => {
    const addRule = (overrides: Partial<Prisma.PriceRuleUncheckedCreateInput> = {}) =>
      prisma.priceRule.create({
        data: {
          courtId,
          dayType: 'WEEKDAY',
          startMinute: 300,
          endMinute: 1020,
          pricePerHour: 80_000,
          ...overrides,
        },
      });

    it.each<[string, Partial<Prisma.PriceRuleUncheckedCreateInput>]>([
      ['price_rules_minutes_valid', { startMinute: -30 }],
      ['price_rules_minutes_valid', { endMinute: 1470 }],
      ['price_rules_minutes_valid', { startMinute: 1020 }],
      ['price_rules_minutes_half_hour', { startMinute: 315 }],
      ['price_rules_minutes_half_hour', { endMinute: 1015 }],
      ['price_rules_price_valid', { pricePerHour: -2 }],
      ['price_rules_price_valid', { pricePerHour: 0 }],
      ['price_rules_price_valid', { pricePerHour: 80_001 }],
    ])('%s refuses %j', async (constraint, overrides) => {
      await expectRefused(addRule(overrides), CHECK_VIOLATION, constraint);
    });

    it('price_rules_no_overlap refuses two prices for the same time', async () => {
      await addRule();

      await expectRefused(
        addRule({ startMinute: 990, endMinute: 1320 }),
        EXCLUSION_VIOLATION,
        'price_rules_no_overlap',
      );
    });

    it('accepts touching rules, the other day type and other courts', async () => {
      await addRule();
      await addRule({ startMinute: 1020, endMinute: 1320 });
      await addRule({ dayType: 'WEEKEND' });
      await addRule({ courtId: await createCourt() });
    });
  });

  describe('payments', () => {
    const pay = async (overrides: Partial<Prisma.PaymentUncheckedCreateInput> = {}) => {
      const booking = await book('18:00', '19:00');
      return prisma.payment.create({
        data: {
          bookingId: booking.id,
          txnRef: `TXN-${++sequence}`,
          amount: 30_000,
          ...overrides,
        },
      });
    };

    it.each<[string, Partial<Prisma.PaymentUncheckedCreateInput>]>([
      ['payments_amount_valid', { amount: -1 }],
      ['payments_refund_valid', { refundAmount: -1 }],
      ['payments_refund_valid', { refundAmount: 30_001 }],
    ])('%s refuses %j', async (constraint, overrides) => {
      await expectRefused(pay(overrides), CHECK_VIOLATION, constraint);
    });

    it('allows several attempts but only one SUCCESS per booking', async () => {
      const { bookingId } = await pay({ status: 'FAILED' });
      const retry = (status: 'SUCCESS' | 'REFUND_PENDING') =>
        prisma.payment.create({
          data: { bookingId, txnRef: `TXN-${++sequence}`, amount: 30_000, status },
        });
      await retry('SUCCESS');

      await expectRefused(retry('SUCCESS'), UNIQUE_VIOLATION, 'payments_one_success_per_booking');
      // What the API does with a second successful payment (section 6.2)
      await retry('REFUND_PENDING');
    });

    it('are never deleted together with a booking, court or account', async () => {
      const { bookingId } = await pay();

      await expectRefused(prisma.booking.delete({ where: { id: bookingId } }), RESTRICT_VIOLATION);
      await expectRefused(prisma.court.delete({ where: { id: courtId } }), RESTRICT_VIOLATION);
      await expectRefused(prisma.user.delete({ where: { id: customerId } }), RESTRICT_VIOLATION);
    });
  });

  // booking-engineer relies on this: a deadlock must be recognisable so it can be retried
  it('reports a deadlock with code 40P01', async () => {
    const courts = [await createCourt(), await createCourt()] as const;
    let started = 0;
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => (release = resolve));

    // Each transaction locks one court, then asks for the one the other transaction holds
    const lockBoth = (first: string, second: string) =>
      prisma.$transaction(async (tx) => {
        await tx.court.update({ where: { id: first }, data: { name: 'Locked' } });
        if (++started === 2) release();
        await bothStarted;
        await tx.court.update({ where: { id: second }, data: { name: 'Locked' } });
      }, PATIENT);

    const results = await Promise.allSettled([
      lockBoth(courts[0], courts[1]),
      lockBoth(courts[1], courts[0]),
    ]);

    expect(errorCodes(results)).toEqual([DEADLOCK]);
  }, 30_000);
});
