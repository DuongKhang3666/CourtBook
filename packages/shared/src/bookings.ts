import { z } from 'zod';
import { MAX_BOOKING_MINUTES, MIN_BOOKING_MINUTES } from './constants';
import { UserRole, bookingSourceSchema, bookingStatusSchema, paymentStatusSchema } from './enums';
import {
  dateSchema,
  idSchema,
  instantSchema,
  minuteSchema,
  moneySchema,
  noteSchema,
  optionalQuery,
  pageQuerySchema,
  pageSchema,
} from './fields';
import { courtSchema, slotSchema } from './venues';

/**
 * A time range on one day in Vietnam. Requests use a date and minutes instead of two timestamps,
 * so a range can never cross midnight and clients do not have to convert time zones.
 */
export const dayRangeSchema = z.object({
  date: dateSchema,
  startMinute: minuteSchema,
  endMinute: minuteSchema,
});

/** For `.refine()`: 1 to 4 hours. It also rejects ranges that end before they start. */
export const isBookingLengthValid = (range: { startMinute: number; endMinute: number }) => {
  const length = range.endMinute - range.startMinute;
  return length >= MIN_BOOKING_MINUTES && length <= MAX_BOOKING_MINUTES;
};
export const bookingLengthError = {
  path: ['endMinute'],
  error: 'Mỗi lần đặt dài từ 1 đến 4 giờ.',
};

/** The money of one booking. Always calculated by the API. */
export const bookingAmountsSchema = z.object({
  totalAmount: moneySchema,
  /** Paid through VNPay to confirm an ONLINE booking. 0 for WALK_IN and BLOCK. */
  depositAmount: moneySchema,
  /** totalAmount - depositAmount. Not tracked: it does not say whether it was already paid. */
  payAtVenueAmount: moneySchema,
});
export type BookingAmounts = z.infer<typeof bookingAmountsSchema>;

/** POST /bookings/quote */
export const quoteRequestSchema = dayRangeSchema
  .extend({ courtId: idSchema })
  .refine(isBookingLengthValid, bookingLengthError);
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

export const quoteResponseSchema = bookingAmountsSchema.extend({
  courtId: idSchema,
  startAt: instantSchema,
  endAt: instantSchema,
  slots: z.array(slotSchema.pick({ startMinute: true }).extend({ price: moneySchema })),
});
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;

/**
 * POST /bookings. There is no amount on purpose: the API calculates the price and deposit.
 * The customer name and phone come from the account.
 */
export const createBookingRequestSchema = dayRangeSchema
  .extend({ courtId: idSchema, note: noteSchema.optional() })
  .refine(isBookingLengthValid, bookingLengthError);
export type CreateBookingRequest = z.infer<typeof createBookingRequestSchema>;

/** One payment attempt, as shown to the customer. */
export const bookingPaymentSchema = z.object({
  id: idSchema,
  txnRef: z.string(),
  status: paymentStatusSchema,
  /** The deposit of the booking, not its total. */
  amount: moneySchema,
  refundAmount: moneySchema,
  createdAt: instantSchema,
  paidAt: instantSchema.nullable(),
  refundedAt: instantSchema.nullable(),
});
export type BookingPayment = z.infer<typeof bookingPaymentSchema>;

/** A booking as its customer sees it: create, detail, cancel and "my bookings". */
export const bookingSchema = bookingAmountsSchema.extend({
  id: idSchema,
  code: z.string(),
  status: bookingStatusSchema,
  source: bookingSourceSchema,
  startAt: instantSchema,
  endAt: instantSchema,
  holdExpiresAt: instantSchema.nullable(),
  note: z.string().nullable(),
  cancelledAt: instantSchema.nullable(),
  cancelReason: z.string().nullable(),
  /**
   * Which side cancelled, never who exactly. Null when the booking is not cancelled, and for old
   * bookings where nobody wrote it down.
   */
  cancelledBy: z.enum([UserRole.CUSTOMER, UserRole.OWNER]).nullable(),
  createdAt: instantSchema,
  venue: z.object({
    id: idSchema,
    slug: z.string(),
    name: z.string(),
    address: z.string(),
    district: z.string(),
    city: z.string(),
    phone: z.string(),
  }),
  court: courtSchema,
  /** Newest first. A customer can retry, so one booking may have several attempts. */
  payments: z.array(bookingPaymentSchema),
  /**
   * What the customer gets back by cancelling now. The percentage applies to the deposit that was
   * paid, so refundAmount is 0 before payment. Null when the customer cannot cancel, for example
   * because the start time has come.
   */
  cancellation: z
    .object({ refundPercent: z.int().min(0).max(100), refundAmount: moneySchema })
    .nullable(),
  /** The hold countdown uses this clock, because the one on the device may be wrong. */
  serverTime: instantSchema,
});
export type Booking = z.infer<typeof bookingSchema>;

/**
 * Tabs of the "my bookings" page. The status alone is not enough: the job that updates it can run
 * late, so the API must also compare the times with now.
 * - UPCOMING: PENDING_PAYMENT with holdExpiresAt > now, CONFIRMED with endAt > now
 * - PLAYED: COMPLETED, NO_SHOW, CONFIRMED with endAt <= now
 * - CANCELLED: CANCELLED, EXPIRED, PENDING_PAYMENT with holdExpiresAt <= now
 */
export const bookingTabSchema = z.enum(['UPCOMING', 'PLAYED', 'CANCELLED']);
export const BookingTab = bookingTabSchema.enum;
export type BookingTab = z.infer<typeof bookingTabSchema>;

/** GET /me/bookings. Without `tab` it returns every booking. */
export const myBookingsQuerySchema = pageQuerySchema.extend({
  tab: optionalQuery(bookingTabSchema),
});
export type MyBookingsQuery = z.infer<typeof myBookingsQuerySchema>;

export const myBookingsResponseSchema = pageSchema(bookingSchema);
export type MyBookingsResponse = z.infer<typeof myBookingsResponseSchema>;

/**
 * POST /bookings/:id/cancel, for the customer and the venue owner, before the start time.
 * The reason is optional, so the request may also have no body at all.
 */
export const cancelBookingRequestSchema = z.object({ reason: noteSchema.optional() }).default({});
export type CancelBookingRequest = z.infer<typeof cancelBookingRequestSchema>;
