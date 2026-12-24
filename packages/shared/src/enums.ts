import { z } from 'zod';

// Each enum gives three things under one name:
//   userRoleSchema   validates input
//   UserRole.OWNER   the value to use in code
//   UserRole         the TypeScript type
// Keep the values in sync with apps/api/prisma/schema.prisma (a test compares them).

export const userRoleSchema = z.enum(['CUSTOMER', 'OWNER', 'ADMIN']);
export const UserRole = userRoleSchema.enum;
export type UserRole = z.infer<typeof userRoleSchema>;

export const sportSchema = z.enum(['BADMINTON', 'PICKLEBALL'], 'Vui lòng chọn môn.');
export const Sport = sportSchema.enum;
export type Sport = z.infer<typeof sportSchema>;

export const venueStatusSchema = z.enum(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED']);
export const VenueStatus = venueStatusSchema.enum;
export type VenueStatus = z.infer<typeof venueStatusSchema>;

export const dayTypeSchema = z.enum(['WEEKDAY', 'WEEKEND']);
export const DayType = dayTypeSchema.enum;
export type DayType = z.infer<typeof dayTypeSchema>;

export const bookingStatusSchema = z.enum([
  'PENDING_PAYMENT',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
  'EXPIRED',
]);
export const BookingStatus = bookingStatusSchema.enum;
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const bookingSourceSchema = z.enum(['ONLINE', 'WALK_IN', 'BLOCK']);
export const BookingSource = bookingSourceSchema.enum;
export type BookingSource = z.infer<typeof bookingSourceSchema>;

export const paymentStatusSchema = z.enum([
  'PENDING',
  'SUCCESS',
  'FAILED',
  'REFUND_PENDING',
  'REFUNDED',
]);
export const PaymentStatus = paymentStatusSchema.enum;
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

/**
 * State of one 30-minute cell in the public grid (section 12.3). Computed by the API, not stored.
 * - AVAILABLE: can be booked
 * - HELD: another customer is paying, it may become free again
 * - BOOKED: taken
 * - TOO_SHORT: free, but the free gap is shorter than the minimum booking
 * - UNAVAILABLE: in the past, blocked by the owner, or has no price
 */
export const slotStatusSchema = z.enum(['AVAILABLE', 'HELD', 'BOOKED', 'TOO_SHORT', 'UNAVAILABLE']);
export const SlotStatus = slotStatusSchema.enum;
export type SlotStatus = z.infer<typeof slotStatusSchema>;
