// Which of the situations of spec 12.4 the page after VNPay shows. Pure, so every combination of
// booking and payment status is tested.
import type { Booking, BookingStatus } from '@courtbook/shared';

export type Attempt = Booking['payments'][number];

export type PaymentResult =
  /** The IPN has not said anything yet, or the booking does not show it yet */
  | 'confirming'
  /** The only situation that says "booked" */
  | 'confirmed'
  /** Not paid, and the slot is still held: try again */
  | 'failed'
  /** Not paid, and the hold is over */
  | 'expired'
  /** The money came but the booking cannot use it, or it has been sent back */
  | 'refund'
  | 'refunded'
  | 'cancelled'
  | 'past';

export function paymentResult(
  /** The status on screen (see `displayStatus`) */
  status: BookingStatus,
  /** The attempt the customer comes back from. Missing when the address does not name one */
  attempt: Attempt | undefined,
  /** What VNPay told the browser. Only decides what to say while nothing is known */
  reportedPaid: boolean,
): PaymentResult {
  if (status === 'CONFIRMED') return 'confirmed';
  if (status === 'COMPLETED' || status === 'NO_SHOW') return 'past';
  // Also for an expired or cancelled booking: the money may still be on its way. A failed attempt
  // too: VNPay may report a failure first and the money later, so paying again would pay twice
  const open = !attempt || attempt.status === 'PENDING' || attempt.status === 'FAILED';
  if (reportedPaid && open) return 'confirming';
  if (status === 'CANCELLED') return 'cancelled';
  if (attempt?.status === 'REFUND_PENDING') return 'refund';
  if (attempt?.status === 'REFUNDED') return 'refunded';
  // Paid, but this answer still has the old status of the booking
  if (attempt?.status === 'SUCCESS') return 'confirming';
  return status === 'EXPIRED' ? 'expired' : 'failed';
}

/** Whether the page should keep asking: something can still arrive for this attempt. */
export const isUnsettled = (result: PaymentResult, attempt: Attempt | undefined) =>
  result === 'confirming' || attempt?.status === 'PENDING';
