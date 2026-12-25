import { z } from 'zod';
import {
  PaymentStatus,
  bookingStatusSchema,
  paymentStatusSchema,
  venueStatusSchema,
} from './enums';
import {
  idSchema,
  instantSchema,
  minuteSchema,
  moneySchema,
  multilineTextSchema,
  optionalQuery,
  pageQuerySchema,
  pageSchema,
} from './fields';
import { ownerCourtSchema } from './owner';

/** Contact details for the admin tables. */
const contactSchema = z.object({
  id: idSchema,
  fullName: z.string(),
  email: z.string(),
  phone: z.string(),
});

/** GET /admin/venues. Without `status` it returns every venue. */
export const adminVenueListQuerySchema = pageQuerySchema.extend({
  status: optionalQuery(venueStatusSchema),
});
export type AdminVenueListQuery = z.infer<typeof adminVenueListQuerySchema>;

/**
 * GET /admin/venues/:id, an item of the list, and the response of approve and reject.
 * Approve has no request body.
 */
export const adminVenueSchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  address: z.string(),
  district: z.string(),
  city: z.string(),
  phone: z.string(),
  status: venueStatusSchema,
  rejectionReason: z.string().nullable(),
  createdAt: instantSchema,
  owner: contactSchema,
  // What the admin checks before approving
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
  imageUrls: z.array(z.string()),
  /** Every court, switched off ones too, with its prices. */
  courts: z.array(ownerCourtSchema),
});
export type AdminVenue = z.infer<typeof adminVenueSchema>;

export const adminVenueListResponseSchema = pageSchema(adminVenueSchema);
export type AdminVenueListResponse = z.infer<typeof adminVenueListResponseSchema>;

/** POST /admin/venues/:id/reject. The owner needs the reason to fix the venue. */
export const rejectVenueRequestSchema = z.object({
  reason: multilineTextSchema(500, 'Vui lòng nhập lý do từ chối.'),
});
export type RejectVenueRequest = z.infer<typeof rejectVenueRequestSchema>;

/** Route parameter of POST /admin/refunds/:paymentId/complete, which has no request body. */
export const paymentIdParamSchema = z.object({ paymentId: idSchema });

/** The only payment statuses that belong on the refund page. */
export const refundStatusSchema = paymentStatusSchema.extract([
  PaymentStatus.REFUND_PENDING,
  PaymentStatus.REFUNDED,
]);
export type RefundStatus = z.infer<typeof refundStatusSchema>;

/** GET /admin/refunds. Without `status` it returns both. */
export const adminRefundListQuerySchema = pageQuerySchema.extend({
  status: optionalQuery(refundStatusSchema),
});
export type AdminRefundListQuery = z.infer<typeof adminRefundListQuerySchema>;

/** Also the response of complete. */
export const adminRefundSchema = z.object({
  paymentId: idSchema,
  txnRef: z.string(),
  /** Transaction number at VNPay, needed to look the payment up there. */
  providerTxnNo: z.string().nullable(),
  /** vnp_ResponseCode. To warn about fraud use `isSuspected`: this code alone can still be 00. */
  responseCode: z.string().nullable(),
  /** VNPay took the money but suspects fraud, in either of its two codes (section 6.2). */
  isSuspected: z.boolean(),
  status: refundStatusSchema,
  /** The deposit that was paid. */
  amount: moneySchema,
  /** The part of it to give back. */
  refundAmount: moneySchema,
  paidAt: instantSchema.nullable(),
  refundedAt: instantSchema.nullable(),
  /** Name of the admin who completed the refund. Null while pending, and for old refunds. */
  refundedBy: z.string().nullable(),
  booking: z.object({
    id: idSchema,
    code: z.string(),
    status: bookingStatusSchema,
    startAt: instantSchema,
    endAt: instantSchema,
    venueName: z.string(),
    courtName: z.string(),
  }),
  customer: contactSchema,
});
export type AdminRefund = z.infer<typeof adminRefundSchema>;

export const adminRefundListResponseSchema = pageSchema(adminRefundSchema);
export type AdminRefundListResponse = z.infer<typeof adminRefundListResponseSchema>;
