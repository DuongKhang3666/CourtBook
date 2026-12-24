import type { Booking, Prisma, PrismaClient } from '../../src/generated/prisma/client';
import { hashPassword } from '../../src/modules/auth/passwords';
import { buildBookings, type DemoBookings } from './bookings';
import { ADMIN, CUSTOMERS, DEMO_PASSWORD, OWNERS, VENUES } from './demo-data';
import { demoId, demoIds } from './ids';
import { DAYS_BACK } from './schedule';
import { DAY_MS, dayNumberOf, momentOf } from './vietnam-time';

const COURT_IDS = VENUES.flatMap((venue) => venue.courts.map((court) => court.id));

type SeedOptions = { now: Date; adminPassword: string };

/**
 * Creates the demo data, or resets it when it is already there. Returns the bookings it wrote.
 *
 * Only touches rows with a demo id and what hangs on them (prices, images, payments). Everything
 * else stays. That includes bookings which other people made on demo courts, and this is why the
 * demo users, venues and courts are updated and never deleted.
 *
 * One transaction: when anything fails, the database stays as it was.
 */
export async function seedDemoData(
  prisma: PrismaClient,
  { now, adminPassword }: SeedOptions,
): Promise<DemoBookings & { skipped: number }> {
  // Hashing is slow on purpose, so it happens before the transaction
  const demoHash = await hashPassword(DEMO_PASSWORD);
  const adminHash = await hashPassword(adminPassword);

  return prisma.$transaction(
    async (tx) => {
      const createdAt = new Date(momentOf(dayNumberOf(now)).getTime() - 90 * DAY_MS);

      // Users before courts: the API locks rows in the same order, so the two cannot deadlock
      for (const user of [ADMIN, ...OWNERS, ...CUSTOMERS]) {
        const passwordHash = user === ADMIN ? adminHash : demoHash;
        const data = { ...user, passwordHash, isActive: true, createdAt, updatedAt: createdAt };
        await tx.user.upsert({ where: { id: user.id }, create: data, update: data });
      }
      await saveVenues(tx, createdAt);
      await deleteDemoBookings(tx);
      return createBookings(tx, now);
    },
    // Enough for a database on another continent. The default is 5 seconds.
    { timeout: 120_000, maxWait: 10_000 },
  );
}

async function saveVenues(tx: Prisma.TransactionClient, createdAt: Date) {
  const times = { createdAt, updatedAt: createdAt };
  const newImages: Prisma.VenueImageCreateManyInput[] = [];
  const newRules: Prisma.PriceRuleCreateManyInput[] = [];

  for (const { images, courts, ...venue } of VENUES) {
    const venueData = { ...venue, ...times };
    await tx.venue.upsert({ where: { id: venue.id }, create: venueData, update: venueData });
    images.forEach((url, sortOrder) => {
      const id = demoId('venueImage', newImages.length + 1);
      newImages.push({ id, venueId: venue.id, url, sortOrder });
    });

    for (const { priceRules, ...court } of courts) {
      const courtData = { ...court, venueId: venue.id, isActive: true, ...times };
      await tx.court.upsert({ where: { id: court.id }, create: courtData, update: courtData });
      for (const rule of priceRules) {
        newRules.push({ id: demoId('priceRule', newRules.length + 1), courtId: court.id, ...rule });
      }
    }
  }

  // Prices and images have no history to keep, so they are replaced. This also removes changes
  // that a visitor made while signed in as a demo owner.
  await tx.venueImage.deleteMany({ where: { venueId: { in: VENUES.map(({ id }) => id) } } });
  await tx.venueImage.createMany({ data: newImages });
  await tx.priceRule.deleteMany({ where: { courtId: { in: COURT_IDS } } });
  await tx.priceRule.createMany({ data: newRules });
}

/** Children first. A payment that a visitor made for a demo booking goes with that booking. */
async function deleteDemoBookings(tx: Prisma.TransactionClient) {
  const ofDemoBooking = { bookingId: demoIds('booking') };
  await tx.paymentEvent.deleteMany({ where: { payment: ofDemoBooking } });
  await tx.payment.deleteMany({ where: ofDemoBooking });
  await tx.booking.deleteMany({ where: { id: demoIds('booking') } });
}

async function createBookings(tx: Prisma.TransactionClient, now: Date) {
  const planned = buildBookings(now);

  // The demo bookings are gone, so the ones still on the courts belong to other people. They stay,
  // and demo bookings that would overlap them are left out. The courts were updated above, which
  // locks them until the end of this transaction, so no new booking can come in between.
  const existing = await tx.booking.findMany({
    where: {
      courtId: { in: COURT_IDS },
      status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'] },
      endAt: { gt: momentOf(dayNumberOf(now) - DAYS_BACK) },
    },
  });
  const overlapsExisting = (booking: Booking) =>
    existing.some(
      (other) =>
        other.courtId === booking.courtId &&
        other.startAt < booking.endAt &&
        booking.startAt < other.endAt,
    );

  const bookings = planned.bookings.filter((booking) => !overlapsExisting(booking));
  const bookingIds = new Set(bookings.map((booking) => booking.id));
  const payments = planned.payments.filter((payment) => bookingIds.has(payment.bookingId));

  await tx.booking.createMany({ data: bookings });
  await tx.payment.createMany({ data: payments });
  return { bookings, payments, skipped: planned.bookings.length - bookings.length };
}
