import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { type Prisma, PrismaClient } from '../../src/generated/prisma/client';
import { startPostgres } from '../helpers/postgres';

// Tries to break the booking rules without a plain INSERT: by UPDATE, with other booking sources,
// and with the full transaction of section 6.1 under load.
describe('booking rules cannot be bypassed', () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let userId: string;
  let venueId: string;
  let courtId: string;
  let sequence = 0;

  beforeAll(async () => {
    container = await startPostgres();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: container.getConnectionUri(), max: 50 }),
    });
    const user = await prisma.user.create({
      data: {
        email: 'qa@example.test',
        passwordHash: 'not-a-real-hash',
        fullName: 'QA',
        phone: '0900000000',
        role: 'OWNER',
      },
    });
    userId = user.id;
    const venue = await prisma.venue.create({
      data: {
        ownerId: userId,
        name: 'QA Venue',
        slug: 'qa-venue',
        address: '1 Test Street',
        district: 'Test District',
        city: 'Test City',
        phone: '0900000000',
        openMinute: 0,
        closeMinute: 1440,
      },
    });
    venueId = venue.id;
  }, 180_000);

  beforeEach(async () => {
    courtId = await createCourt();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  const createCourt = async () =>
    (await prisma.court.create({ data: { venueId, name: 'Court', sport: 'PICKLEBALL' } })).id;

  const at = (time: string) => new Date(`2027-01-15T${time}:00+07:00`);

  const data = (
    start: string,
    end: string,
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ): Prisma.BookingUncheckedCreateInput => ({
    code: `QA-${++sequence}`,
    courtId,
    userId,
    createdById: userId,
    source: 'ONLINE',
    status: 'CONFIRMED',
    startAt: at(start),
    endAt: at(end),
    totalAmount: 100_000,
    depositAmount: 30_000,
    ...overrides,
  });

  interface PrismaPgError {
    meta?: {
      driverAdapterError?: { cause?: { originalCode?: string; originalMessage?: string } };
    };
  }

  const causeOf = (error: unknown) => (error as PrismaPgError).meta?.driverAdapterError?.cause;
  const codeOf = (error: unknown) => causeOf(error)?.originalCode;

  const expectOverlap = async (query: Promise<unknown>) =>
    expect(
      await query.then(
        () => 'accepted',
        (error: unknown) => codeOf(error),
      ),
    ).toBe('23P01');

  it('refuses to extend a booking into the next one', async () => {
    const first = await prisma.booking.create({ data: data('18:00', '19:00') });
    await prisma.booking.create({ data: data('19:00', '20:00') });

    await expectOverlap(
      prisma.booking.update({ where: { id: first.id }, data: { endAt: at('19:30') } }),
    );
  });

  it('refuses to move a booking to a busy court', async () => {
    await prisma.booking.create({ data: data('18:00', '19:00') });
    const other = await prisma.booking.create({
      data: data('18:30', '19:30', { courtId: await createCourt() }),
    });

    await expectOverlap(prisma.booking.update({ where: { id: other.id }, data: { courtId } }));
  });

  it.each(['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] as const)(
    'refuses to change a cancelled booking to %s after its slot was sold again',
    async (status) => {
      const cancelled = await prisma.booking.create({
        data: data('18:00', '19:00', { status: 'CANCELLED', holdExpiresAt: at('17:00') }),
      });
      await prisma.booking.create({ data: data('18:00', '19:00') });

      await expectOverlap(prisma.booking.update({ where: { id: cancelled.id }, data: { status } }));
    },
  );

  it.each(['WALK_IN', 'BLOCK'] as const)('refuses a %s over an online booking', async (source) => {
    await prisma.booking.create({ data: data('18:00', '19:00') });

    await expectOverlap(
      prisma.booking.create({
        data: data('18:30', '19:30', { source, userId: null, depositAmount: 0 }),
      }),
    );
  });

  // Section 6.1 step 3, with different ranges that all share 19:00-20:00
  it('sells an expired hold to exactly 1 of 100 simultaneous customers', async () => {
    const expired = await prisma.booking.create({
      data: data('18:00', '20:00', {
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(Date.now() - 1000),
      }),
    });
    const ranges = [
      ['18:00', '20:00'],
      ['18:30', '20:30'],
      ['19:00', '21:00'],
    ] as const;

    const results = await Promise.allSettled(
      Array.from({ length: 100 }, (_, index) => {
        const [start, end] = ranges[index % ranges.length]!;
        return prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;
            await tx.booking.updateMany({
              where: { courtId, status: 'PENDING_PAYMENT', holdExpiresAt: { lte: new Date() } },
              data: { status: 'EXPIRED' },
            });
            await tx.booking.create({
              data: data(start, end, {
                status: 'PENDING_PAYMENT',
                holdExpiresAt: new Date(Date.now() + 600_000),
              }),
            });
          },
          { maxWait: 30_000, timeout: 30_000 },
        );
      }),
    );

    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused.map((result) => codeOf(result.reason))).toEqual(Array(99).fill('23P01'));
    expect(await prisma.booking.count({ where: { courtId, status: 'PENDING_PAYMENT' } })).toBe(1);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: expired.id } })).status).toBe(
      'EXPIRED',
    );
  }, 60_000);

  // Section 6.2: the refund must be saved even though confirming the booking failed
  it('keeps the payment update after a refused confirmation in a savepoint', async () => {
    const late = await prisma.booking.create({
      data: data('18:00', '19:00', { status: 'EXPIRED' }),
    });
    const payment = await prisma.payment.create({
      data: { bookingId: late.id, txnRef: `QA-${++sequence}`, amount: late.depositAmount },
    });
    await prisma.booking.create({ data: data('18:00', '19:00') });

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SAVEPOINT confirm_late`;
      await expectOverlap(
        tx.booking.update({ where: { id: late.id }, data: { status: 'CONFIRMED' } }),
      );
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT confirm_late`;
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'REFUND_PENDING', refundAmount: late.depositAmount },
      });
    });

    const [booking, refunded] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: late.id } }),
      prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }),
    ]);
    expect(booking.status).toBe('EXPIRED');
    expect(refunded).toMatchObject({ status: 'REFUND_PENDING', refundAmount: late.depositAmount });
  });

  describe('deposit rules also apply to updates', () => {
    const online = {};
    const walkIn = { source: 'WALK_IN', depositAmount: 0 } as const;

    // The constraint name matters: a refusal by another rule would hide a missing one
    it.each<
      [
        string,
        string,
        Partial<Prisma.BookingUncheckedCreateInput>,
        Prisma.BookingUncheckedUpdateInput,
      ]
    >([
      [
        'total lowered below the deposit',
        'bookings_deposit_valid',
        online,
        { totalAmount: 29_999 },
      ],
      [
        'deposit raised above the total',
        'bookings_deposit_valid',
        online,
        { depositAmount: 100_001 },
      ],
      ['negative deposit at the counter', 'bookings_deposit_valid', walkIn, { depositAmount: -1 }],
      ['deposit removed', 'bookings_deposit_online_only', online, { depositAmount: 0 }],
      ['ONLINE to WALK_IN', 'bookings_deposit_online_only', online, { source: 'WALK_IN' }],
      ['ONLINE to BLOCK', 'bookings_deposit_online_only', online, { source: 'BLOCK' }],
      ['deposit at the counter', 'bookings_deposit_online_only', walkIn, { depositAmount: 1_000 }],
      ['WALK_IN to ONLINE', 'bookings_deposit_online_only', walkIn, { source: 'ONLINE' }],
    ])('refuses: %s (%s)', async (_case, constraint, start, change) => {
      const booking = await prisma.booking.create({ data: data('18:00', '19:00', start) });

      const cause = await prisma.booking.update({ where: { id: booking.id }, data: change }).then(
        () => 'accepted',
        (error: unknown) => causeOf(error),
      );
      expect(cause).toMatchObject({
        originalCode: '23514',
        originalMessage: expect.stringContaining(`"${constraint}"`),
      });
    });

    it('accepts a total lowered to exactly the deposit', async () => {
      const booking = await prisma.booking.create({ data: data('18:00', '19:00') });

      await prisma.booking.update({ where: { id: booking.id }, data: { totalAmount: 30_000 } });
    });
  });
});
