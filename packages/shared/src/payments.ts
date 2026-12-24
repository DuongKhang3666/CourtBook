import { z } from 'zod';
import { idSchema, instantSchema } from './fields';

/** POST /bookings/:id/payments. No request body: the amount is the deposit saved in the booking. */
export const createPaymentResponseSchema = z.object({
  paymentId: idSchema,
  txnRef: z.string(),
  /** Send the browser to this VNPay page. */
  paymentUrl: z.url(),
  expiresAt: instantSchema,
});
export type CreatePaymentResponse = z.infer<typeof createPaymentResponseSchema>;

/**
 * Parameters VNPay sends to both the IPN and the return URL.
 * - Do not use the normal validation pipe on the IPN: VNPay needs a RspCode, not a 400.
 * - The signature covers every `vnp_` parameter, so unknown ones are kept (looseObject).
 */
export const vnpayCallbackSchema = z.looseObject({
  vnp_TxnRef: z.string(),
  /** Deposit in VND times 100. */
  vnp_Amount: z.string().regex(/^\d+$/),
  vnp_ResponseCode: z.string(),
  vnp_TransactionStatus: z.string(),
  vnp_SecureHash: z.string(),
  vnp_TransactionNo: z.string().optional(),
  vnp_PayDate: z.string().optional(),
});
export type VnpayCallback = z.infer<typeof vnpayCallbackSchema>;

/** Our answer to the IPN (section 6.2). The field names are set by VNPay. */
export const vnpayIpnResponseSchema = z.object({
  RspCode: z.enum(['00', '01', '02', '04', '97', '99']),
  Message: z.string(),
});
export type VnpayIpnResponse = z.infer<typeof vnpayIpnResponseSchema>;

/**
 * GET /payments/vnpay/return. For display only, it never changes a booking.
 * The page then polls GET /bookings/:id, because only the IPN confirms a payment.
 */
export const vnpayReturnResponseSchema = z.object({
  signatureValid: z.boolean(),
  /** What VNPay told the browser. Not proof that the booking is confirmed. */
  reportedSuccess: z.boolean(),
  /** Null when the signature is wrong or the payment is unknown. */
  bookingId: idSchema.nullable(),
  txnRef: z.string().nullable(),
});
export type VnpayReturnResponse = z.infer<typeof vnpayReturnResponseSchema>;
