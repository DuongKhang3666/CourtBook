import { z } from 'zod';
import { MAX_NEXT_SLOTS } from './constants';
import { slotStatusSchema, sportSchema } from './enums';
import {
  dateSchema,
  idSchema,
  inputStringSchema,
  instantSchema,
  minuteSchema,
  moneySchema,
  optionalQuery,
  pageQuerySchema,
  pageSchema,
} from './fields';

// Public pages: list, detail and the availability grid

/** GET /venues */
export const venueListQuerySchema = pageQuerySchema.extend({
  // normalize(): names are stored that way, see textSchema
  q: optionalQuery(inputStringSchema().normalize().trim().max(100)),
  district: optionalQuery(inputStringSchema().normalize().trim().max(100)),
  sport: optionalQuery(sportSchema),
  date: optionalQuery(dateSchema),
});
export type VenueListQuery = z.infer<typeof venueListQuerySchema>;

export const venueCardSchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  district: z.string(),
  city: z.string(),
  coverImageUrl: z.string().nullable(),
  sports: z.array(sportSchema),
  /** Lowest price per hour. Null while the venue has no price. */
  priceFrom: moneySchema.nullable(),
  /** Nearest start times with at least one free hour. Empty when the query has no `date`. */
  nextSlots: z
    .array(z.object({ courtId: idSchema, sport: sportSchema, startMinute: minuteSchema }))
    .max(MAX_NEXT_SLOTS),
});
export type VenueCard = z.infer<typeof venueCardSchema>;

export const venueListResponseSchema = pageSchema(venueCardSchema);
export type VenueListResponse = z.infer<typeof venueListResponseSchema>;

export const courtSchema = z.object({
  id: idSchema,
  name: z.string(),
  sport: sportSchema,
});
export type Court = z.infer<typeof courtSchema>;

/**
 * GET /venues/districts, for the district filter: distinct names in alphabetical order, only from
 * ACTIVE venues. The API must declare this route before /venues/:slug.
 */
export const districtListResponseSchema = z.object({ items: z.array(z.string()) });
export type DistrictListResponse = z.infer<typeof districtListResponseSchema>;

/**
 * Slugs that would hide another route, such as /venues/districts. A venue must never get one:
 * when its name produces a reserved slug, add a suffix as for a duplicate name.
 */
export const RESERVED_VENUE_SLUGS: readonly string[] = ['districts'];

/** For GET /venues/:slug. An unknown slug is not a validation error but a 404. */
export const venueSlugParamSchema = z.object({ slug: inputStringSchema().max(200) });

/** GET /venues/:slug. Only active courts are listed. */
export const venueDetailSchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  address: z.string(),
  district: z.string(),
  city: z.string(),
  phone: z.string(),
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
  imageUrls: z.array(z.string()),
  courts: z.array(courtSchema),
});
export type VenueDetail = z.infer<typeof venueDetailSchema>;

/** GET /venues/:id/availability */
export const availabilityQuerySchema = z.object({ date: dateSchema });
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

/**
 * One 30-minute cell. This is public, so it must never say who booked it: no name, phone,
 * booking id or booking code.
 */
export const slotSchema = z.object({
  startMinute: minuteSchema,
  status: slotStatusSchema,
  /** Price of these 30 minutes, not per hour. Null when the slot has no price. */
  price: moneySchema.nullable(),
});
export type Slot = z.infer<typeof slotSchema>;

export const availabilityResponseSchema = z.object({
  venueId: idSchema,
  date: dateSchema,
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
  /** One entry per slot from openMinute to closeMinute, in order. */
  courts: z.array(courtSchema.extend({ slots: z.array(slotSchema) })),
  serverTime: instantSchema,
});
export type AvailabilityResponse = z.infer<typeof availabilityResponseSchema>;
