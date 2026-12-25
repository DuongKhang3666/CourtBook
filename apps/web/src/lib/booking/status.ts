// How a booking is shown to its customer (spec 12.4, 12.6). The API decides what a booking is and
// how much money is involved; this file only words it.
import { REFUND_TIERS, type Booking, type BookingStatus } from '@courtbook/shared';
import { formatDeadline } from '@/lib/format';

export const STATUS_LABELS: Record<BookingStatus, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã đặt',
  COMPLETED: 'Đã chơi',
  NO_SHOW: 'Không đến',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn giữ chỗ',
};

/**
 * The job that moves bookings on can run late, so times are compared too, like the API does for
 * its tabs: an unpaid hold past its end has expired, a confirmed booking that is over was played.
 */
export function displayStatus(
  booking: Pick<Booking, 'status' | 'holdExpiresAt' | 'endAt'>,
  now: number,
): BookingStatus {
  const { status, holdExpiresAt, endAt } = booking;
  if (status === 'PENDING_PAYMENT' && holdExpiresAt && Date.parse(holdExpiresAt) <= now) {
    return 'EXPIRED';
  }
  if (status === 'CONFIRMED' && Date.parse(endAt) <= now) return 'COMPLETED';
  return status;
}

export type PolicyLine = { text: string; passed: boolean };

/** The refund rules with the dates and times of this booking instead of "24 hours before". */
export function cancellationPolicy(startAt: string, now: number): PolicyLine[] {
  const start = Date.parse(startAt);
  const deadlineOf = (hours: number) => start - hours * 3_600_000;

  const lines = REFUND_TIERS.map(({ minHoursBefore, percent }, index): PolicyLine => {
    const deadline = deadlineOf(minHoursBefore);
    const previous = REFUND_TIERS[index - 1];
    const refund = percent === 0 ? 'không được hoàn cọc' : `được hoàn ${percent}% tiền cọc`;
    const until = formatDeadline(deadline);
    const text = !previous
      ? `Hủy trước ${until}: ${refund}.`
      : minHoursBefore > 0
        ? `Hủy sau đó, trước ${until}: ${refund}.`
        : `Hủy sau ${formatDeadline(deadlineOf(previous.minHoursBefore))} hoặc không đến: ${refund}.`;
    return { text, passed: deadline <= now };
  });
  return [
    ...lines,
    { text: `Từ ${formatDeadline(start)} (giờ chơi) thì không hủy được nữa.`, passed: false },
  ];
}

/** "9:05". Rounded up, so that "0:00" only shows when the time really is over. */
export function formatCountdown(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** What screen readers are told about the hold: at 5 minutes, 2 minutes and the end only. */
export function holdAnnouncement(milliseconds: number) {
  if (milliseconds <= 0) return 'Đã hết thời gian giữ chỗ.';
  if (milliseconds <= 2 * 60_000) return 'Còn dưới 2 phút để giữ chỗ.';
  if (milliseconds <= 5 * 60_000) return 'Còn dưới 5 phút để giữ chỗ.';
  return '';
}

/** Which side cancelled (the API never says who exactly, and not for old bookings). */
export function cancelledText({ cancelledBy }: Pick<Booking, 'cancelledBy'>) {
  if (cancelledBy === null) return 'Đã hủy';
  return cancelledBy === 'CUSTOMER' ? 'Bạn đã hủy' : 'Chủ sân đã hủy';
}
