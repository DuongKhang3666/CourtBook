// Where the customer's money is, in words (spec 4 and 12.4). Every amount comes from the API.
import type { Booking, BookingStatus } from '@courtbook/shared';
import { formatMoney } from '@/lib/format';

export type Money = {
  /** Deposit that counts for this booking and has not been sent back */
  deposit: number;
  /** Waiting to be sent back by an admin */
  refundPending: number;
  refunded: number;
  /** The part of a returned payment that the customer does not get back */
  notReturned: number;
};

export function moneyOf(payments: Booking['payments']): Money {
  const money: Money = { deposit: 0, refundPending: 0, refunded: 0, notReturned: 0 };
  for (const { status, amount, refundAmount } of payments) {
    if (status === 'SUCCESS') money.deposit += amount;
    if (status === 'REFUND_PENDING') money.refundPending += refundAmount;
    if (status === 'REFUNDED') money.refunded += refundAmount;
    if (status === 'REFUND_PENDING' || status === 'REFUNDED') {
      money.notReturned += amount - refundAmount;
    }
  }
  return money;
}

/** The short sentences under a booking. `status` is the one on screen (see `displayStatus`). */
export function moneyLines(
  booking: Pick<Booking, 'payments' | 'payAtVenueAmount'>,
  status: BookingStatus,
): string[] {
  const { deposit, refundPending, refunded, notReturned } = moneyOf(booking.payments);
  const nothingPaid = !deposit && !refundPending && !refunded && !notReturned;
  const lines: string[] = [];
  // An open attempt: the customer may have paid and the IPN is not here. Do not claim otherwise
  const unknown = nothingPaid && booking.payments.some((payment) => payment.status === 'PENDING');
  const noResult = 'Chưa nhận được kết quả thanh toán từ VNPay.';

  if (status === 'CONFIRMED' || status === 'COMPLETED') {
    if (deposit) lines.push(`Đã trả cọc ${formatMoney(deposit)}.`);
    if (status === 'CONFIRMED' && deposit) {
      lines.push(`Còn trả tại sân ${formatMoney(booking.payAtVenueAmount)}.`);
    }
  } else if (status === 'PENDING_PAYMENT') {
    if (nothingPaid) lines.push(unknown ? noResult : 'Chưa trả cọc.');
  } else {
    // Cancelled, expired or no-show: what was paid stays with the venue unless it is returned
    const kept = deposit + notReturned;
    if (nothingPaid) lines.push(unknown ? noResult : 'Bạn chưa trả tiền cho đơn này.');
    if (kept) lines.push(`Không được hoàn ${formatMoney(kept)} tiền cọc.`);
  }
  if (refundPending) lines.push(`Chờ hoàn ${formatMoney(refundPending)}.`);
  if (refunded) lines.push(`Đã hoàn ${formatMoney(refunded)}.`);
  return lines;
}

/** Refunds are sent by hand, so no date is promised. */
export const MANUAL_REFUND_NOTE = 'Tiền hoàn được chuyển thủ công nên không về ngay.';
