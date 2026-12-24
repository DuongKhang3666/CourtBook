// What the dialog before cancelling says (spec 12.4). The amounts are those of the API: this file
// only puts them into sentences.
import { REFUND_TIERS, type Booking } from '@courtbook/shared';
import { formatMoney } from '@/lib/format';
import { MANUAL_REFUND_NOTE, moneyOf } from './money';

/** Below this many hours before the start nothing comes back. */
const LAST_REFUND_HOURS = Math.min(
  ...REFUND_TIERS.filter((tier) => tier.percent > 0).map((tier) => tier.minHoursBefore),
);

export type CancelWording = {
  lines: string[];
  /** The label of the button that cancels. It says what happens to the money */
  confirm: string;
};

export function cancelWording(
  booking: Pick<Booking, 'payments'>,
  { refundPercent, refundAmount }: NonNullable<Booking['cancellation']>,
): CancelWording {
  const { deposit } = moneyOf(booking.payments);

  if (!deposit) {
    const lines = ['Đơn này chưa trả cọc nên không có tiền nào cần hoàn.'];
    if (booking.payments.some((payment) => payment.status === 'PENDING')) {
      lines.push('Nếu bạn vừa trả ở VNPay và tiền đến sau khi hủy, bạn sẽ được hoàn 100%.');
    }
    return { lines, confirm: 'Hủy đơn' };
  }
  if (!refundAmount) {
    return {
      lines: [
        `Còn chưa đầy ${LAST_REFUND_HOURS} giờ là đến giờ chơi, nên ${formatMoney(deposit)} tiền cọc không được hoàn lại.`,
      ],
      confirm: `Hủy đơn, mất cọc ${formatMoney(deposit)}`,
    };
  }
  return {
    lines: [
      `Bạn được hoàn ${formatMoney(refundAmount)} (${refundPercent}% của ${formatMoney(deposit)} tiền cọc đã trả).`,
      MANUAL_REFUND_NOTE,
    ],
    confirm: `Hủy đơn, nhận lại ${formatMoney(refundAmount)}`,
  };
}

/** What to say after cancelling, from the booking the API answered with. */
export function cancelledSummary(booking: Pick<Booking, 'payments'>): string {
  const { deposit, refundPending, refunded, notReturned } = moneyOf(booking.payments);
  const back = refundPending + refunded;
  const kept = deposit + notReturned;
  if (back) return `Đã hủy đơn. Bạn được hoàn ${formatMoney(back)}.`;
  if (kept) return `Đã hủy đơn. ${formatMoney(kept)} tiền cọc không được hoàn lại.`;
  return 'Đã hủy đơn.';
}

export function cancelErrorMessage(error: { code?: string; message: string }) {
  if (error.code === 'BOOKING_STARTED') return 'Đã đến giờ chơi nên không hủy được nữa.';
  if (error.code === 'INVALID_STATUS') return 'Đơn này không còn hủy được. Trạng thái đã thay đổi.';
  // Cancelling twice gives the same answer, so pressing again is safe
  return `Chưa biết đơn đã hủy hay chưa, bấm lại cũng an toàn. ${error.message}`;
}
