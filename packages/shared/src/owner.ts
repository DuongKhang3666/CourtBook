import { z } from 'zod';
import {
  bookingAmountsSchema,
  bookingLengthError,
  dayRangeSchema,
  isBookingLengthValid,
} from './bookings';
import { MAX_CALENDAR_DAYS } from './constants';
import {
  bookingSourceSchema,
  bookingStatusSchema,
  dayTypeSchema,
  sportSchema,
  venueStatusSchema,
} from './enums';
import {
  dateRangeError,
  dateSchema,
  dateRangeTooLongError,
  idSchema,
  inputStringSchema,
  instantSchema,
  isDateRangeValid,
  isDateRangeWithin,
  isMinuteRangeValid,
  minuteRangeError,
  minuteSchema,
  noteSchema,
  optionalPhoneSchema,
  optionalTextSchema,
  phoneSchema,
  pricePerHourSchema,
  textSchema,
} from './fields';
import { courtSchema, venueDetailSchema } from './venues';

// Venue

/**
 * An http(s) address, or a picture that is part of the web app, such as /images/venues/court-1.webp
 * (the seed uses those). Nothing else, so a link can never run a script.
 */
const isImageUrl = (value: string) =>
  /^\/images\/[\w/-]+\.(webp|jpe?g|png)$/.test(value) ||
  z.url({ protocol: /^https?$/ }).safeParse(value).success;

// No `.default()` here: the PATCH schema below would apply it too and overwrite saved data
const venueFields = z.object({
  name: textSchema(100, 'Vui lòng nhập tên cơ sở.'),
  description: optionalTextSchema(2000).optional(),
  address: textSchema(200, 'Vui lòng nhập địa chỉ.'),
  district: textSchema(100, 'Vui lòng nhập quận/huyện.'),
  city: textSchema(100, 'Vui lòng nhập tỉnh/thành phố.'),
  phone: phoneSchema,
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
  /** In display order */
  imageUrls: z
    .array(inputStringSchema().max(2000).refine(isImageUrl, 'Đường dẫn ảnh không hợp lệ.'))
    .max(10, 'Tối đa 10 ảnh.')
    .optional(),
});

const openingHoursError = {
  path: ['closeMinute'],
  error: 'Giờ đóng cửa phải sau giờ mở cửa.',
};

/** POST /owner/venues. The API creates the slug and sets the status to PENDING_APPROVAL. */
export const createVenueRequestSchema = venueFields.refine(
  (venue) => venue.openMinute < venue.closeMinute,
  openingHoursError,
);
export type CreateVenueRequest = z.infer<typeof createVenueRequestSchema>;

/**
 * PATCH /owner/venues/:id. Only the sent fields change.
 * When just one of openMinute/closeMinute is sent, the API must compare it with the saved one.
 * Updating a REJECTED venue sends it back to PENDING_APPROVAL.
 */
export const updateVenueRequestSchema = venueFields
  .partial()
  .refine(
    ({ openMinute, closeMinute }) =>
      openMinute === undefined || closeMinute === undefined || openMinute < closeMinute,
    openingHoursError,
  );
export type UpdateVenueRequest = z.infer<typeof updateVenueRequestSchema>;

// Price rules

export const priceRuleSchema = z.object({
  dayType: dayTypeSchema,
  startMinute: minuteSchema,
  endMinute: minuteSchema,
  pricePerHour: pricePerHourSchema,
});
export type PriceRule = z.infer<typeof priceRuleSchema>;

/** Two rules clash when they share a day type and some time. Touching rules are fine. */
const hasNoOverlap = (rules: PriceRule[]) =>
  rules.every((a, index) =>
    rules
      .slice(index + 1)
      .every(
        (b) =>
          a.dayType !== b.dayType || a.endMinute <= b.startMinute || b.endMinute <= a.startMinute,
      ),
  );

/** PUT /owner/courts/:id/price-rules. Replaces all rules of the court. */
export const replacePriceRulesRequestSchema = z.object({
  rules: z
    .array(priceRuleSchema.refine(isMinuteRangeValid, minuteRangeError))
    // 48 slots per day and 2 day types: more rules than this must overlap
    .max(96, 'Quá nhiều khung giá.')
    .refine(hasNoOverlap, 'Các khung giá đang chồng giờ nhau.'),
});
export type ReplacePriceRulesRequest = z.infer<typeof replacePriceRulesRequestSchema>;

// Court

/** POST /owner/venues/:id/courts */
export const createCourtRequestSchema = z.object({
  name: textSchema(100, 'Vui lòng nhập tên sân.'),
  sport: sportSchema,
});
export type CreateCourtRequest = z.infer<typeof createCourtRequestSchema>;

/** PATCH /owner/courts/:id. Courts are switched off with `isActive`, never deleted. */
export const updateCourtRequestSchema = createCourtRequestSchema
  .extend({ isActive: z.boolean() })
  .partial();
export type UpdateCourtRequest = z.infer<typeof updateCourtRequestSchema>;

/** Response of the court and price rule endpoints. */
export const ownerCourtSchema = courtSchema.extend({
  isActive: z.boolean(),
  priceRules: z.array(priceRuleSchema),
});
export type OwnerCourt = z.infer<typeof ownerCourtSchema>;

/**
 * GET /owner/venues/:id, and the response of POST and PATCH.
 * Unlike the public detail, it includes inactive courts.
 */
export const ownerVenueSchema = venueDetailSchema.extend({
  status: venueStatusSchema,
  rejectionReason: z.string().nullable(),
  courts: z.array(ownerCourtSchema),
});
export type OwnerVenue = z.infer<typeof ownerVenueSchema>;

/** GET /owner/venues: every venue of the owner in any status, without courts and prices. */
export const ownerVenueListResponseSchema = z.object({
  items: z.array(
    ownerVenueSchema.pick({
      id: true,
      slug: true,
      name: true,
      address: true,
      district: true,
      city: true,
      status: true,
      rejectionReason: true,
    }),
  ),
});
export type OwnerVenueListResponse = z.infer<typeof ownerVenueListResponseSchema>;

// Calendar and bookings at the counter

/** A booking as the venue owner sees it. Contains customer data: never use it in a public route. */
export const ownerBookingSchema = bookingAmountsSchema.extend({
  id: idSchema,
  code: z.string(),
  courtId: idSchema,
  source: bookingSourceSchema,
  status: bookingStatusSchema,
  startAt: instantSchema,
  endAt: instantSchema,
  holdExpiresAt: instantSchema.nullable(),
  /** Null for BLOCK. */
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  note: z.string().nullable(),
});
export type OwnerBooking = z.infer<typeof ownerBookingSchema>;

/** GET /owner/venues/:id/calendar. Both dates are included. */
export const calendarQuerySchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine(isDateRangeValid, dateRangeError)
  .refine(isDateRangeWithin(MAX_CALENDAR_DAYS), dateRangeTooLongError(MAX_CALENDAR_DAYS));
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

export const calendarResponseSchema = z.object({
  venueId: idSchema,
  from: dateSchema,
  to: dateSchema,
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
  courts: z.array(courtSchema.extend({ isActive: z.boolean() })),
  /** Only bookings that occupy a court. CANCELLED and EXPIRED ones are left out. */
  bookings: z.array(ownerBookingSchema),
});
export type CalendarResponse = z.infer<typeof calendarResponseSchema>;

/** POST /owner/courts/:id/walk-ins. The API calculates the price. There is no deposit. */
export const createWalkInRequestSchema = dayRangeSchema
  .extend({
    customerName: textSchema(100, 'Vui lòng nhập tên khách.'),
    customerPhone: optionalPhoneSchema,
    note: noteSchema.optional(),
  })
  .refine(isBookingLengthValid, bookingLengthError);
export type CreateWalkInRequest = z.infer<typeof createWalkInRequestSchema>;

/**
 * POST /owner/courts/:id/walk-ins/quote answers with a `quoteResponseSchema` without a deposit.
 * POST /bookings/quote is for customers, and refuses a game that has started.
 */
export const walkInQuoteRequestSchema = dayRangeSchema.refine(
  isBookingLengthValid,
  bookingLengthError,
);
export type WalkInQuoteRequest = z.infer<typeof walkInQuoteRequestSchema>;

/** POST /owner/courts/:id/blocks. The 1-4 hour limit is for bookings, repairs can take all day. */
export const createBlockRequestSchema = dayRangeSchema
  .extend({ note: noteSchema.optional() })
  .refine(isMinuteRangeValid, minuteRangeError);
export type CreateBlockRequest = z.infer<typeof createBlockRequestSchema>;
