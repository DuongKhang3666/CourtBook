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
/** Owners plan repairs earlier than customers book. */
export const MAX_BLOCK_ADVANCE_DAYS = 90;

/** How long an unpaid online booking keeps its slot. */
export const HOLD_MINUTES = 10;
export const MAX_PENDING_BOOKINGS = 2;

/**
 * Online customers pay only a deposit through VNPay and the rest at the venue. The percentage
 * depends on the average price per hour of the booking: 30% below the threshold, 50% from it.
 * Compare integers instead of dividing:
 * `totalAmount * 60 >= DEPOSIT_THRESHOLD_PER_HOUR * lengthInMinutes`.
 */
export const DEPOSIT_THRESHOLD_PER_HOUR = 150_000;
export const DEPOSIT_PERCENT_BELOW_THRESHOLD = 30;
export const DEPOSIT_PERCENT_FROM_THRESHOLD = 50;

/** The deposit is rounded up to a multiple of this, but never above the total. */
export const DEPOSIT_ROUNDING = 1_000;

/**
 * Nobody can cancel once the start time has come, neither the customer nor the venue owner.
 *
 * Refund when a customer cancels, as a percentage of the deposit they paid, not of the total.
 * Best tier first: the first tier whose `minHoursBefore` is not greater than the hours left applies.
 */
export const REFUND_TIERS = [
  { minHoursBefore: 24, percent: 100 },
  { minHoursBefore: 6, percent: 50 },
  { minHoursBefore: 0, percent: 0 },
] as const;

/** When the venue owner cancels before the start time, the customer gets the whole deposit back. */
export const OWNER_CANCEL_REFUND_PERCENT = 100;

/** Start times suggested on a venue card. */
export const MAX_NEXT_SLOTS = 3;

/**
 * Technical limits, not business rules: one request must not read the whole bookings table.
 * 366 days is one leap year.
 */
export const MAX_CALENDAR_DAYS = 31;
export const MAX_REPORT_DAYS = 366;

/**
 * Technical limit, not a business rule: the price of 4 hours must fit in a PostgreSQL integer
 * (about 2.1 billion).
 */
export const MAX_PRICE_PER_HOUR = 500_000_000;
