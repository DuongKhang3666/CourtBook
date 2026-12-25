// A second, much simpler version of the business rules: plain objects in memory, no database, no
// locks, and nothing imported from the app. Written from sections 4, 6.2 and 8 of the spec, not
// from the code. booking-model.spec.ts lets the same events happen to both and compares them.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const HALF_HOUR = 30 * MINUTE;

export type Status =
  'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'EXPIRED';

export type Source = 'ONLINE' | 'WALK_IN' | 'BLOCK';

/** What VNPay says: paid, not paid, or paid but suspected of fraud. */
export type Verdict = 'paid' | 'failed' | 'suspected';

/**
 * Decisions of the product owner that are one value each. The other files of these tests take them
 * from here, so that a new decision changes one line.
 */
export const RULES = {
  /** Hours can be taken as long as this end of them is still to come. */
  takeUntil: { ONLINE: 'start', WALK_IN: 'end', BLOCK: 'start' } as Record<Source, 'start' | 'end'>,
  /** The same for the owner who cancels. Not decided yet for a walk-in that has begun. */
  ownerCancelsUntil: { ONLINE: 'start', WALK_IN: 'start', BLOCK: 'start' } as Record<
    Source,
    'start' | 'end'
  >,
  /** The last day that can be taken, counted from today. */
  daysAhead: { ONLINE: 14, WALK_IN: 14, BLOCK: 90 } as Record<Source, number>,
  /** What a payment may be when VNPay reports that the money was taken. */
  takesMoney: ['PENDING', 'FAILED'],
  noShowHours: 24,
  ownerRefundPercent: 100,
};

export type Codes = [vnpResponseCode: string, vnpTransactionStatus: string];

/** The meaning of the two codes together. */
export function verdictOf([code, status]: Codes): Verdict {
  if (code === '07' || (code === '00' && status === '07')) return 'suspected';
  return code === '00' && status === '00' ? 'paid' : 'failed';
}

/** 00:00 in Vietnam, 7 hours before UTC, of the day that contains this moment. */
export const midnightOf = (moment: number) =>
  Math.floor((moment + 7 * HOUR) / DAY) * DAY - 7 * HOUR;

export type ModelCourt = {
  venue: number;
  /** Minutes after midnight. */
  open: number;
  close: number;
  pricePerHour: number;
  isOn: boolean;
  /** Midnight of the day on which the court was added. */
  since: number;
};

export type ModelPayment = {
  txnRef: string;
  amount: number;
  status: string;
  refundAmount: number;
  /** What VNPay said in the call that decided the status. Missing before that. */
  codes?: Codes;
  /** The number of the admin who sent the money back. */
  refundedBy?: number;
};

export type ModelBooking = {
  id: string;
  source: Source;
  /** Only ONLINE. */
  customer?: number;
  court: number;
  start: number;
  end: number;
  total: number;
  deposit: number;
  holdEnds: number;
  state: 'WAITING' | 'BOOKED' | 'MISSED' | 'CANCELLED';
  cancelledBy?: 'CUSTOMER' | 'OWNER';
  payments: ModelPayment[];
};

type Time = Pick<ModelBooking, 'court' | 'start' | 'end'>;

export class Model {
  bookings: ModelBooking[] = [];

  constructor(
    readonly courts: ModelCourt[],
    public now: number,
  ) {}

  /** What the clock makes of a booking, whether or not the job has written it down yet. */
  statusOf(booking: ModelBooking): Status {
    switch (booking.state) {
      case 'CANCELLED':
        return 'CANCELLED';
      case 'MISSED':
        return 'NO_SHOW';
      case 'BOOKED':
        return booking.end <= this.now ? 'COMPLETED' : 'CONFIRMED';
      case 'WAITING':
        return booking.holdEnds <= this.now ? 'EXPIRED' : 'PENDING_PAYMENT';
    }
  }

  takesCourt = (booking: ModelBooking) =>
    !['CANCELLED', 'EXPIRED'].includes(this.statusOf(booking));

  private isFree({ court, start, end }: Time) {
    return !this.bookings.some(
      (other) =>
        other.court === court && other.start < end && other.end > start && this.takesCourt(other),
    );
  }

  /** Whether these hours have a price now. Somebody else may have them. */
  isOffered(source: Source, time: Time) {
    const lastMidnight = midnightOf(this.now) + RULES.daysAhead[source] * DAY;
    const { isOn, open, close } = this.courts[time.court]!;
    const midnight = midnightOf(time.start);
    return (
      isOn &&
      time.start >= midnight + open * MINUTE &&
      time.end <= midnight + close * MINUTE &&
      time[RULES.takeUntil[source]] > this.now &&
      time.start < lastMidnight + DAY
    );
  }

  /** Whether these hours can be taken now. A customer also needs `hold` to agree. */
  canTake = (source: Source, time: Time) => this.isOffered(source, time) && this.isFree(time);

  priceOf({ court, start, end }: Time) {
    const { pricePerHour } = this.courts[court]!;
    const total = (pricePerHour * (end - start)) / HOUR;
    const percent = pricePerHour >= 150_000 ? 50 : 30;
    return { total, deposit: Math.ceil((total * percent) / 100 / 1000) * 1000 };
  }

  // ---- Customers ----

  /** Whether a new hold is allowed. The same request sent again gives the first hold back. */
  hold(wanted: Time & { customer: number }): ModelBooking | boolean {
    const mine = this.bookings.filter(
      (booking) =>
        booking.customer === wanted.customer && this.statusOf(booking) === 'PENDING_PAYMENT',
    );
    const same = mine.find(
      ({ court, start, end }) =>
        court === wanted.court && start === wanted.start && end === wanted.end,
    );
    return same ?? (mine.length < 2 && this.canTake('ONLINE', wanted));
  }

  canPay(booking: ModelBooking) {
    return booking.state === 'WAITING' && booking.holdEnds - this.now >= MINUTE;
  }

  /** VNPay reports a payment. Returns the RspCode. */
  settle(txnRef: string, amount: number, codes: Codes): string {
    const verdict = verdictOf(codes);
    const booking = this.bookings.find((one) => one.payments.some((p) => p.txnRef === txnRef));
    const payment = booking?.payments.find((one) => one.txnRef === txnRef);
    if (!booking || !payment) return '01';
    if (payment.amount !== amount) return '04';
    const open = verdict === 'failed' ? ['PENDING'] : RULES.takesMoney;
    if (!open.includes(payment.status)) return '02';
    payment.codes = codes;
    if (verdict === 'failed') {
      payment.status = 'FAILED';
      return '00';
    }
    const status = this.statusOf(booking);
    const isBackInTime = status === 'EXPIRED' && booking.start > this.now && this.isFree(booking);
    if (verdict === 'paid' && (status === 'PENDING_PAYMENT' || isBackInTime)) {
      booking.state = 'BOOKED';
      payment.status = 'SUCCESS';
    } else {
      payment.status = 'REFUND_PENDING';
      payment.refundAmount = payment.amount;
    }
    return '00';
  }

  /** What the customer would get back now, or null when it is too late to cancel. */
  refundOf(booking: ModelBooking): number | null {
    const isOpen = ['PENDING_PAYMENT', 'CONFIRMED'].includes(this.statusOf(booking));
    const left = booking.start - this.now;
    if (!isOpen || left <= 0) return null;
    const paid = this.depositOf(booking)?.amount ?? 0;
    return left >= 24 * HOUR ? paid : left >= 6 * HOUR ? Math.ceil(paid / 2) : 0;
  }

  depositOf = (booking: ModelBooking) =>
    booking.payments.find((payment) => payment.status === 'SUCCESS');

  /** The customer cancels. Like all of the following, it returns the HTTP status. */
  cancel(booking: ModelBooking): number {
    return this.close(booking, 'CUSTOMER', this.refundOf(booking));
  }

  // ---- The owner and the admin ----

  /** Not while the customer may be paying. */
  cancelAsOwner(booking: ModelBooking): number {
    const isPossible =
      this.statusOf(booking) === 'CONFIRMED' &&
      booking[RULES.ownerCancelsUntil[booking.source]] > this.now;
    const paid = this.depositOf(booking)?.amount ?? 0;
    return this.close(
      booking,
      'OWNER',
      isPossible ? (paid * RULES.ownerRefundPercent) / 100 : null,
    );
  }

  private close(booking: ModelBooking, by: 'CUSTOMER' | 'OWNER', refund: number | null): number {
    if (booking.state === 'CANCELLED') return 200; // a second click changes nothing
    if (refund === null) return 409;
    booking.state = 'CANCELLED';
    booking.cancelledBy = by;
    const deposit = this.depositOf(booking);
    if (deposit && refund > 0) {
      deposit.status = 'REFUND_PENDING';
      deposit.refundAmount = refund;
    }
    return 200;
  }

  miss(booking: ModelBooking): number {
    if (booking.state === 'MISSED') return 200;
    const isPossible =
      booking.source !== 'BLOCK' &&
      booking.state === 'BOOKED' &&
      this.now >= booking.start &&
      this.now <= booking.end + RULES.noShowHours * HOUR;
    if (!isPossible) return 409;
    booking.state = 'MISSED';
    return 200;
  }

  /** Whether the admin is warned before sending the money back. */
  isSuspected = ({ codes }: ModelPayment) =>
    codes !== undefined && verdictOf(codes) === 'suspected';

  giveBack(payment: ModelPayment, admin: number): number {
    if (payment.status === 'REFUND_PENDING') {
      payment.status = 'REFUNDED';
      payment.refundedBy = admin;
    }
    return payment.status === 'REFUNDED' ? 200 : 409;
  }

  // ---- The dashboard: section 8, "Công thức dashboard" ----

  /** Both ends are midnights, `to` is the one after the last day. Without `venue`: all of them. */
  figures(from: number, to: number, venue?: number) {
    const courts = this.courts.flatMap((court, index) =>
      venue === undefined || court.venue === venue ? [{ ...court, index }] : [],
    );
    const inPeriod = this.bookings.filter(
      ({ court, start }) =>
        start >= from && start < to && courts.some(({ index }) => index === court),
    );
    const isReal = (booking: ModelBooking) =>
      booking.source !== 'BLOCK' &&
      ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(this.statusOf(booking));

    const revenueOf = (booking: ModelBooking) => {
      const status = this.statusOf(booking);
      if (status === 'CONFIRMED' || status === 'COMPLETED') return booking.total;
      if (status !== 'NO_SHOW' && status !== 'CANCELLED') return 0;
      return booking.payments
        .filter((payment) => !['PENDING', 'FAILED'].includes(payment.status))
        .reduce((sum, payment) => sum + payment.amount - payment.refundAmount, 0);
    };

    // One half hour of one court after the other, as one would count them on paper
    const hours = Array.from({ length: 24 }, () => ({ isShown: false, booked: 0, bookable: 0 }));
    for (const { index, isOn, since, open, close } of courts) {
      const mine = inPeriod.filter(({ court }) => court === index);
      const isInService = isOn || mine.some(isReal);
      for (let cell = from; cell < to; cell += HALF_HOUR) {
        const midnight = from + Math.floor((cell - from) / DAY) * DAY;
        const minute = (cell - midnight) / MINUTE;
        const covers = ({ start, end }: ModelBooking) => start <= cell && end > cell;
        const isBooked = mine.some((booking) => isReal(booking) && covers(booking));
        const isBlocked = mine.some(
          (booking) => booking.source === 'BLOCK' && this.takesCourt(booking) && covers(booking),
        );
        const isOpen = isInService && midnight >= since && minute >= open && minute < close;
        if (!isOpen && !isBooked) continue;
        const hour = hours[Math.floor(minute / 60)]!;
        hour.isShown = true;
        if (isBooked) hour.booked++;
        if (!isBlocked) hour.bookable++;
      }
    }
    const rate = (booked: number, bookable: number) => (bookable === 0 ? null : booked / bookable);
    const sum = (key: 'booked' | 'bookable') => hours.reduce((all, hour) => all + hour[key], 0);

    const revenueByDay = [];
    for (let day = from; day < to; day += DAY) {
      const ofDay = inPeriod.filter(({ start }) => start >= day && start < day + DAY);
      revenueByDay.push(ofDay.reduce((all, booking) => all + revenueOf(booking), 0));
    }
    return {
      revenue: revenueByDay.reduce((all, day) => all + day, 0),
      bookingCount: inPeriod.filter(isReal).length,
      occupancyRate: rate(sum('booked'), sum('bookable')),
      revenueByDay,
      occupancyByHour: hours.flatMap(({ isShown, booked, bookable }, hour) =>
        isShown ? [{ hour, occupancyRate: rate(booked, bookable) }] : [],
      ),
    };
  }
}
