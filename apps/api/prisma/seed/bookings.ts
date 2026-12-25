import type { Booking, Payment } from '../../src/generated/prisma/client';
import { BookingDraft } from './booking-draft';
import { CUSTOMERS, type DemoUser, REGULAR_NAMES, WALK_IN_NAMES } from './demo-data';
import { demoId } from './ids';
import {
  FIRST_UPCOMING_OUTCOME,
  PAST_OUTCOMES,
  playOutcome,
  UPCOMING_OUTCOMES,
} from './online-outcomes';
import { createRandom, type Random } from './random';
import { priceOf } from './rules';
import { buildSchedule, type TakenSlot } from './schedule';
import { dateOf, dayNumberOf, dayTypeOf, HOUR_MS, MINUTE_MS, momentOf } from './vietnam-time';

const REPAIR_NOTES = ['Thay lưới và kẻ lại vạch sân', 'Bảo trì đèn', 'Vệ sinh mặt sân'];
const CUSTOMER_NOTES = ['Cho mình thuê 2 vợt nhé.', 'Mình đến trễ khoảng 10 phút.'];

export type DemoBookings = { bookings: Booking[]; payments: Payment[] };

/**
 * Second half of the bookings: who booked each slot, and what happened to it.
 *
 * Everything happened before today 00:00, so running the seed in the morning and in the evening
 * gives the same rows. The only exception are the two bookings that are being paid right now.
 */
export function buildBookings(now: Date): DemoBookings {
  const today = momentOf(dayNumberOf(now)).getTime();
  const schedule = buildSchedule(now);
  const onlineCustomers = chooseOnlineCustomers(schedule);
  const bookings: Booking[] = [];
  const payments: Payment[] = [];
  const usedCodes = new Set<string>();
  const counts = { past: 0, upcoming: 0, held: 0 };

  for (const slot of schedule) {
    const random = createRandom(
      `booking ${dateOf(slot.dayNumber)} ${slot.court.id} ${slot.startMinute}`,
    );
    const booking = newBooking(slot, demoId('booking', bookings.length + 1), random, usedCodes);
    bookings.push(booking);
    const draft = new BookingDraft(booking, payments, random, today);
    const isPast = booking.startAt.getTime() < today;
    const customer = onlineCustomers.get(slot);

    if (slot.kind === 'BLOCK') {
      closeForRepairs(draft, random, today);
    } else if (slot.kind === 'HELD') {
      // Not the first customers: visitors sign in as those, and a customer may only hold 2
      payRightNow(draft, CUSTOMERS[counts.held === 0 ? 3 : 4], now, counts.held === 1);
      counts.held++;
    } else if (customer) {
      const outcomes = isPast ? PAST_OUTCOMES : UPCOMING_OUTCOMES;
      const count = isPast ? counts.past++ : counts.upcoming++;
      const isFirstUpcoming = !isPast && count === 0;
      const outcome = isFirstUpcoming ? FIRST_UPCOMING_OUTCOME : outcomes[count % outcomes.length]!;
      playOutcome(outcome, draft, customer, random, today);
      if (random.chance(0.15)) booking.note = random.pick(CUSTOMER_NOTES);
    } else {
      writeDownWalkIn(draft, slot.kind === 'REGULAR', random, today);
    }
  }
  return { bookings, payments };
}

/** Every customer books online at most once a day, so nobody is in two places at the same time. */
function chooseOnlineCustomers(schedule: TakenSlot[]): Map<TakenSlot, DemoUser> {
  const chosen = new Map<TakenSlot, DemoUser>();

  for (const dayNumber of new Set(schedule.map((slot) => slot.dayNumber))) {
    const slots = schedule.filter((slot) => slot.dayNumber === dayNumber);
    const random = createRandom(`customers ${dateOf(dayNumber)}`);
    // The two customers who are paying right now already have a booking on that day
    const isHeldDay = slots.some((slot) => slot.kind === 'HELD');

    for (const customer of isHeldDay ? CUSTOMERS.slice(0, 3) : CUSTOMERS) {
      const free = slots.filter((slot) => slot.kind === 'OPEN' && !chosen.has(slot));
      if (free.length > 0 && random.chance(0.75)) chosen.set(random.pick(free), customer);
    }
  }
  return chosen;
}

/** The columns that do not depend on what happens later. Starts as a walk-in. */
function newBooking(slot: TakenSlot, id: string, random: Random, usedCodes: Set<string>): Booking {
  const { court, venue, dayNumber, startMinute, endMinute } = slot;
  const startAt = momentOf(dayNumber, startMinute);
  return {
    id,
    code: newCode(random, usedCodes),
    courtId: court.id,
    userId: null,
    source: 'WALK_IN',
    status: 'CONFIRMED',
    startAt,
    endAt: momentOf(dayNumber, endMinute),
    totalAmount:
      slot.kind === 'BLOCK'
        ? 0
        : priceOf(court.priceRules, dayTypeOf(dayNumber), startMinute, endMinute),
    depositAmount: 0,
    holdExpiresAt: null,
    customerName: null,
    customerPhone: null,
    note: null,
    cancelledAt: null,
    cancelledById: null,
    cancelReason: null,
    createdById: venue.ownerId,
    createdAt: startAt,
    updatedAt: startAt,
  };
}

function closeForRepairs(draft: BookingDraft, random: Random, today: number) {
  const { booking } = draft;
  const latest = Math.min(booking.startAt.getTime(), today);
  booking.source = 'BLOCK';
  booking.note = random.pick(REPAIR_NOTES);
  booking.createdAt = random.time(latest - 72 * HOUR_MS, latest - 24 * HOUR_MS);
  booking.updatedAt = booking.createdAt;
  draft.keep();
}

/** The owner writes these down when somebody calls or walks in. Paid at the venue. */
function writeDownWalkIn(draft: BookingDraft, isRegular: boolean, random: Random, today: number) {
  const { booking } = draft;
  const start = booking.startAt.getTime();
  const latest = Math.min(start, today);
  booking.customerName = random.pick(isRegular ? REGULAR_NAMES : WALK_IN_NAMES);
  if (isRegular || random.chance(0.6)) {
    booking.customerPhone = `0900000${random.between(100, 999)}`;
  }
  booking.createdAt = random.time(latest - 48 * HOUR_MS, latest - 5 * MINUTE_MS);
  booking.updatedAt = booking.createdAt;

  const luck = isRegular ? 0 : random.between(1, 40);
  if (luck === 1 && start < today) draft.miss();
  else if (luck === 2) {
    // The customer calls, but it is the owner who presses the button
    const cancelledAt = random.time(booking.createdAt.getTime(), latest).getTime();
    draft.cancel(cancelledAt, booking.createdById, 'Khách gọi báo hủy.');
  } else draft.keep();
}

/** The hold has just started, and runs out 8 minutes after the seed. */
function payRightNow(draft: BookingDraft, customer: DemoUser, now: Date, hasFailedOnce: boolean) {
  const created = now.getTime() - 2 * MINUTE_MS;
  draft.holdFor(customer, created);
  if (hasFailedOnce) draft.failToPay(created + 0.25 * MINUTE_MS);
  draft.openPayment(created + 1.5 * MINUTE_MS);
}

/** Without 0, O, 1, I and L, which look alike. "DM" tells demo bookings apart. */
function newCode(random: Random, usedCodes: Set<string>): string {
  const characters = [...'23456789ABCDEFGHJKMNPQRSTUVWXYZ'];
  let code: string;
  do {
    code = `DM${Array.from({ length: 6 }, () => random.pick(characters)).join('')}`;
  } while (usedCodes.has(code));
  usedCodes.add(code);
  return code;
}
