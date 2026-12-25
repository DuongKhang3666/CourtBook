import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBookings } from '../seed/bookings';
import { ACTIVE_VENUES, ADMIN, CUSTOMERS, VENUES } from '../seed/demo-data';
import { depositOf, priceOf, refundPercentOf } from '../seed/rules';
import { checkTarget } from '../seed/safety';

// The generated data against the rules of section 4. No database: many possible "todays"
// are checked. The limits are written out as numbers here on purpose.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('money', () => {
  const rules = [
    { dayType: 'WEEKDAY' as const, startMinute: 300, endMinute: 1020, pricePerHour: 80_000 },
    { dayType: 'WEEKDAY' as const, startMinute: 1020, endMinute: 1320, pricePerHour: 120_000 },
  ];

  it('adds up the price per half hour, like the example of the spec', () => {
    expect(priceOf(rules, 'WEEKDAY', 990, 1080)).toBe(160_000);
    expect(() => priceOf(rules, 'WEEKDAY', 1290, 1350)).toThrow('No WEEKDAY price at minute 1320');
    expect(() => priceOf(rules, 'WEEKEND', 990, 1080)).toThrow('No WEEKEND price');
  });

  it.each([
    [160_000, 90, 48_000], // the example of the spec
    [149_998, 60, 45_000], // just below the threshold: 30%, rounded up from 44.999,4
    [150_000, 60, 75_000], // exactly on the threshold: 50%
    [225_000, 90, 113_000], // 112.500 rounded up
    [600, 60, 600], // never more than the total
  ])('deposit of %d for %d minutes is %d', (total, minutes, deposit) => {
    expect(depositOf(total, minutes)).toBe(deposit);
  });

  it.each([
    [24 * HOUR, 100],
    [24 * HOUR - 1, 50],
    [6 * HOUR, 50],
    [6 * HOUR - 1, 0],
    [1, 0],
  ])('cancelling %d ms before the start gives back %d%%', (before, percent) => {
    const start = new Date('2026-12-24T18:00:00+07:00');
    expect(refundPercentOf(start, new Date(start.getTime() - before))).toBe(percent);
  });
});

it('demo prices cover the opening hours and lie on both sides of the deposit threshold', () => {
  const prices = VENUES.flatMap((venue) =>
    venue.courts.flatMap(({ priceRules }) => {
      for (const dayType of ['WEEKDAY', 'WEEKEND'] as const) {
        // Throws when a slot has no price
        priceOf(priceRules, dayType, venue.openMinute, venue.closeMinute);
      }
      return priceRules.map((rule) => rule.pricePerHour);
    }),
  );
  expect(Math.min(...prices)).toBeLessThan(150_000);
  expect(Math.max(...prices)).toBeGreaterThan(150_000);
});

it('every picture of a demo venue is a file of the web app', () => {
  const publicFolder = resolve(__dirname, '../../../web/public');
  const missing = VENUES.flatMap((venue) => venue.images).filter(
    (url) => !existsSync(resolve(publicFolder, `.${url}`)),
  );
  expect(missing).toEqual([]);
});

describe('bookings, with every fifth day of a year as "today"', () => {
  // Together with these times: every weekday meets every time, including the seconds around
  // midnight and hours when Vietnam and UTC are on different dates
  const clocks = ['00:00:01', '06:30:00', '12:00:00', '18:15:00', '23:59:59'];
  const todays = Array.from({ length: 73 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 11, 1) + index * 5 * DAY).toISOString().slice(0, 10);
    return {
      today: new Date(`${date}T00:00:00+07:00`).getTime(),
      now: new Date(`${date}T${clocks[index % clocks.length]}+07:00`),
    };
  });

  const courts = new Map(
    ACTIVE_VENUES.flatMap((venue) => venue.courts.map((court) => [court.id, { venue, court }])),
  );
  /** Minutes since 00:00 in Vietnam of the day on which the booking starts. */
  const minutesOf = (startAt: Date, time: Date) => {
    const midnight = Math.floor((startAt.getTime() + 7 * HOUR) / DAY) * DAY - 7 * HOUR;
    return (time.getTime() - midnight) / MINUTE;
  };
  const occupies = (status: string) => status !== 'CANCELLED' && status !== 'EXPIRED';

  /** Everything that is wrong with the data of one day, as text. */
  function findProblems(now: Date, today: number): string[] {
    const { bookings, payments } = buildBookings(now);
    const problems: string[] = [];
    const paymentsOf = Map.prototype.get.bind(
      payments.reduce(
        (map, payment) =>
          map.set(payment.bookingId, [...(map.get(payment.bookingId) ?? []), payment]),
        new Map<string, typeof payments>(),
      ),
    ) as (id: string) => typeof payments | undefined;

    for (const booking of bookings) {
      const { startAt, endAt, createdAt, cancelledAt, source, status } = booking;
      const check = (isRight: boolean, rule: string) => {
        if (!isRight) problems.push(`${now.toISOString()} ${booking.code} ${status}: ${rule}`);
      };
      const { venue, court } = courts.get(booking.courtId)!;
      const start = minutesOf(startAt, startAt);
      const end = minutesOf(startAt, endAt);
      const minutes = end - start;

      check(start % 30 === 0 && end % 30 === 0, 'half hours');
      check(start >= venue.openMinute && end <= venue.closeMinute, 'opening hours');
      check(minutes >= 60 && minutes <= 240, '1 to 4 hours');
      check(startAt.getTime() >= today - 30 * DAY, 'not older than 30 days');
      check(startAt.getTime() < today + 8 * DAY, 'not further than 7 days');
      check(createdAt < startAt && createdAt <= now, 'made before the start and before now');
      check(startAt.getTime() - createdAt.getTime() <= 14 * DAY, 'at most 14 days ahead');
      check(booking.updatedAt >= createdAt && booking.updatedAt <= now, 'last change');

      // Price
      const weekday = new Date(startAt.getTime() + 7 * HOUR).getUTCDay();
      const dayType = weekday === 0 || weekday === 6 ? 'WEEKEND' : 'WEEKDAY';
      let total = 0;
      for (let slot = start; slot < end; slot += 30) {
        const [rule, ...others] = court.priceRules.filter(
          (rule) =>
            rule.dayType === dayType && rule.startMinute <= slot && rule.endMinute >= slot + 30,
        );
        check(rule !== undefined && others.length === 0, 'one price per slot');
        total += rule!.pricePerHour / 2;
      }
      check(booking.totalAmount === (source === 'BLOCK' ? 0 : total), 'total');

      // Deposit
      const percent = total / (minutes / 60) < 150_000 ? 30 : 50;
      const deposit = Math.ceil((total * percent) / 100 / 1000) * 1000;
      check(booking.depositAmount === (source === 'ONLINE' ? deposit : 0), 'deposit');

      // Status against time
      const isPast = startAt.getTime() < today;
      if (isPast) check(!['CONFIRMED', 'PENDING_PAYMENT'].includes(status), 'past status');
      else check(!['COMPLETED', 'NO_SHOW'].includes(status), 'upcoming status');
      check((status === 'CANCELLED') === (cancelledAt !== null), 'cancel time');
      if (cancelledAt) check(cancelledAt >= createdAt && cancelledAt < startAt, 'cancel order');
      const isOwnerReason = booking.cancelReason?.startsWith('Sân bị dột') ?? false;
      const byOwner = source !== 'ONLINE' || isOwnerReason;
      const canceller = byOwner ? venue.ownerId : booking.userId;
      check(booking.cancelledById === (cancelledAt ? canceller : null), 'who cancelled');

      // Payments
      const attempts = paymentsOf(booking.id) ?? [];
      const paid = attempts.filter((payment) => payment.paidAt !== null);
      const byStatus = attempts.map((payment) => payment.status).sort();
      const refundable = paid.reduce((sum, payment) => sum + payment.refundAmount, 0);

      for (const payment of attempts) {
        check(payment.amount === booking.depositAmount, 'payment amount');
        check(payment.createdAt >= createdAt && payment.updatedAt <= now, 'payment time');
        check(payment.createdAt < booking.holdExpiresAt!, 'payment started during the hold');
        check(
          (payment.paidAt !== null) ===
            ['SUCCESS', 'REFUND_PENDING', 'REFUNDED'].includes(payment.status),
          'paid time',
        );
        check((payment.status === 'REFUNDED') === (payment.refundedAt !== null), 'refund time');
        check(payment.refundedById === (payment.refundedAt ? ADMIN.id : null), 'who refunded');
        const { responseCode, transactionStatus } = payment;
        const codes = `${responseCode} ${transactionStatus}`;
        const isSuspected = codes === '00 07';
        if (payment.paidAt) check(codes === '00 00' || isSuspected, 'codes of a payment');
        else if (payment.status === 'PENDING') check(codes === 'null null', 'no codes yet');
        else check(['24 02', '51 02'].includes(codes), 'codes of a failure');
        if (isSuspected) {
          check(payment.status === 'REFUND_PENDING' && status === 'EXPIRED', 'suspected');
          check(payment.refundAmount === payment.amount, 'suspected money goes back in full');
        }
        if (payment.refundedAt) check(payment.refundedAt > payment.paidAt!, 'refund order');
        check(payment.refundAmount > 0 === payment.status.startsWith('REFUND'), 'refund amount');
      }

      if (source !== 'ONLINE') {
        check(attempts.length === 0 && booking.holdExpiresAt === null, 'no online payment');
        check(booking.userId === null && booking.createdById === venue.ownerId, 'by the owner');
        continue;
      }
      check(booking.userId === booking.createdById, 'by the customer');
      check(
        booking.holdExpiresAt!.getTime() - createdAt.getTime() === 10 * MINUTE,
        'hold of 10 minutes',
      );
      if (['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(status)) {
        check(byStatus.filter((s) => s === 'SUCCESS').length === 1, 'paid exactly once');
        const deposits = paid.length * booking.depositAmount - refundable;
        check(deposits === booking.depositAmount, 'an extra payment goes back in full');
      }
      if (status === 'EXPIRED') {
        check(!byStatus.includes('SUCCESS'), 'expired without a kept payment');
        check(refundable === paid.length * booking.depositAmount, 'late payment goes back');
      }
      if (status === 'PENDING_PAYMENT') {
        check(booking.holdExpiresAt! > now, 'still on hold');
        check(byStatus.includes('PENDING') && paid.length === 0, 'being paid');
      }
      if (cancelledAt) {
        const hours = (startAt.getTime() - cancelledAt.getTime()) / HOUR;
        const expected = byOwner || hours >= 24 ? 100 : hours >= 6 ? 50 : 0;
        check(refundable * 100 === booking.depositAmount * paid.length * expected, 'refund');
        check(paid.length === 1 || cancelledAt < booking.holdExpiresAt!, 'unpaid cancel');
      }
    }

    // No overlap on a court. Cancelled and expired bookings do not count.
    const taken = bookings.filter((booking) => occupies(booking.status));
    const byCourtAndStart = [...taken].sort((a, b) =>
      a.courtId === b.courtId ? +a.startAt - +b.startAt : a.courtId < b.courtId ? -1 : 1,
    );
    byCourtAndStart.forEach((booking, index) => {
      const next = byCourtAndStart[index + 1];
      if (next?.courtId === booking.courtId && next.startAt < booking.endAt) {
        problems.push(`${now.toISOString()} ${booking.code} overlaps ${next.code}`);
      }
    });

    for (const customer of CUSTOMERS) {
      const own = bookings.filter((booking) => booking.userId === customer.id);
      const clashes = own.some((a) =>
        own.some((b) => a !== b && a.startAt < b.endAt && b.startAt < a.endAt),
      );
      if (clashes) problems.push(`${now.toISOString()} ${customer.email} is in two places`);

      // How many of their other holds were running when each booking was made
      const mostHolds = Math.max(
        ...own.map(
          ({ createdAt }) =>
            own.filter((other) => other.createdAt <= createdAt && createdAt < other.holdExpiresAt!)
              .length,
        ),
      );
      if (mostHolds > 2) problems.push(`${now.toISOString()} ${customer.email} holds too many`);
    }

    // What a visitor should see tonight and tomorrow evening at every venue
    for (const [name, midnight] of [
      ['today', today],
      ['tomorrow', today + DAY],
    ] as const) {
      for (const venue of ACTIVE_VENUES) {
        let takenSlots = 0;
        let freeSlots = 0;
        for (const court of venue.courts) {
          const onCourt = taken.filter((booking) => booking.courtId === court.id);
          for (let minute = 17 * 60; minute < 21 * 60; minute += 30) {
            const time = midnight + minute * MINUTE;
            const isTaken = onCourt.some((b) => +b.startAt <= time && time < +b.endAt);
            if (isTaken) takenSlots++;
            else freeSlots++;
          }
        }
        if (takenSlots < 3) problems.push(`${now.toISOString()} ${venue.slug} ${name} is empty`);
        if (freeSlots < 4) problems.push(`${now.toISOString()} ${venue.slug} ${name} is full`);
      }
    }

    const has = <T extends string>(values: T[], ...expected: string[]) => {
      const missing = expected.filter((value) => !values.includes(value as T));
      if (missing.length > 0) problems.push(`${now.toISOString()} no ${missing.join(', ')}`);
    };
    has(
      bookings.map((b) => b.source),
      'ONLINE',
      'WALK_IN',
      'BLOCK',
    );
    has(
      bookings.filter((b) => b.source === 'ONLINE').map((b) => b.status),
      ...['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'EXPIRED'],
    );
    has(
      payments.map((payment) => payment.status),
      ...['PENDING', 'SUCCESS', 'FAILED', 'REFUND_PENDING', 'REFUNDED'],
    );
    if (payments.filter((payment) => payment.transactionStatus === '07').length !== 1) {
      problems.push(`${now.toISOString()} needs exactly one suspected payment`);
    }
    if (new Set(bookings.map((b) => b.code)).size !== bookings.length) {
      problems.push(`${now.toISOString()} repeats a booking code`);
    }
    return problems;
  }

  it('follow every rule', () => {
    const problems = todays.flatMap(({ now, today }) => findProblems(now, today));
    expect(problems.slice(0, 20)).toEqual([]);
  }, 180_000);

  it('are busier in the evening than at noon', () => {
    const { bookings } = buildBookings(todays[0]!.now);
    const countAt = (hour: number) =>
      bookings.filter((booking) => {
        const minute = hour * 60;
        return (
          booking.source !== 'BLOCK' &&
          occupies(booking.status) &&
          minutesOf(booking.startAt, booking.startAt) <= minute &&
          minute < minutesOf(booking.startAt, booking.endAt)
        );
      }).length;

    expect(countAt(19)).toBeGreaterThan(2 * countAt(12));
  });
});

describe('which database may be seeded', () => {
  const local = 'postgresql://user:secret-word@localhost:5433/courtbook';
  const remote = 'postgresql://user:secret-word@db.example.test/courtbook';
  const allowed = {
    DATABASE_URL: remote,
    SEED_REMOTE_HOST: 'db.example.test',
    SEED_ADMIN_PASSWORD: 'a-long-secret-password',
  };

  it('a local one needs nothing else', () => {
    expect(checkTarget({ DATABASE_URL: local }).adminPassword).toBe('courtbook-admin');
    expect(checkTarget({ DATABASE_URL: local, SEED_ADMIN_PASSWORD: 'mine' }).adminPassword).toBe(
      'mine',
    );
  });

  it('a remote one needs its host name and an admin password', () => {
    expect(checkTarget(allowed)).toMatchObject({
      databaseUrl: remote,
      adminPassword: 'a-long-secret-password',
    });
  });

  it.each([
    ['nothing is set', { ...allowed, SEED_REMOTE_HOST: undefined }],
    ['the variable is only "true"', { ...allowed, SEED_REMOTE_HOST: 'true' }],
    ['another host is allowed', { ...allowed, SEED_REMOTE_HOST: 'other.example.test' }],
    ['the admin password is missing', { ...allowed, SEED_ADMIN_PASSWORD: undefined }],
    ['the admin password is short', { ...allowed, SEED_ADMIN_PASSWORD: 'short' }],
    [
      'the admin password is the public one',
      { ...allowed, SEED_ADMIN_PASSWORD: 'courtbook-admin' },
    ],
    ['NODE_ENV is production', { DATABASE_URL: local, NODE_ENV: 'production' }],
    ['?host= points elsewhere', { DATABASE_URL: `${local}?host=db.example.test` }],
    ['the address is missing', {}],
    ['the address is broken', { DATABASE_URL: 'secret-word' }],
  ])('refuses when %s, without showing the password', (_case, env) => {
    expect(() => checkTarget(env)).toThrow(/^(?!.*secret-word)/s);
  });
});
