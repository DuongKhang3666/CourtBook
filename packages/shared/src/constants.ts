// Business rules from section 4 of PROJECT_SPEC.md

/** Time zone used to display every date in the product. */
export const APP_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/**
 * Vietnam has no daylight saving time, so its offset never changes.
 * Midnight of a date is `new Date(`${date}T00:00:00${APP_UTC_OFFSET}`)`.
 */
export const APP_UTC_OFFSET = '+07:00';

export const MINUTES_PER_DAY = 1440;

/** Every booking starts and ends at minute 00 or 30, and prices are summed per slot. */
export const SLOT_MINUTES = 30;

export const MIN_BOOKING_MINUTES = 60;
export const MAX_BOOKING_MINUTES = 240;
export const MAX_ADVANCE_DAYS = 14;

/** How long an unpaid online booking keeps its slot. */
export const HOLD_MINUTES = 10;
export const MAX_PENDING_BOOKINGS = 2;

/**
 * Refund when a customer cancels, best tier first: the first tier whose `minHoursBefore` is not
 * greater than the hours left applies. When the venue owner cancels, the refund is always 100%.
 */
export const REFUND_TIERS = [
  { minHoursBefore: 24, percent: 100 },
  { minHoursBefore: 6, percent: 50 },
  { minHoursBefore: 0, percent: 0 },
] as const;

export const OWNER_CANCEL_REFUND_PERCENT = 100;

/** Start times suggested on a venue card. */
export const MAX_NEXT_SLOTS = 3;

/**
 * Technical limit, not a business rule: the price of 4 hours must fit in a PostgreSQL integer
 * (about 2.1 billion).
 */
export const MAX_PRICE_PER_HOUR = 500_000_000;
