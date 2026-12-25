// On the way through the login page it is easy to believe the time is already booked
import { pickedFromReturnPath } from '@/lib/booking/params';
import { formatDate, formatTimeRangeOfDay } from '@/lib/format';

export function PickedTime({ next, step }: { next: string | null; step: string }) {
  const picked = pickedFromReturnPath(next);
  if (!picked) return null;
  return (
    <p className="rounded-lg border-2 border-court-badminton p-3">
      Bạn đang chọn{' '}
      <strong className="font-semibold tabular-nums">
        {formatTimeRangeOfDay(picked.startMinute, picked.endMinute)}, {formatDate(picked.date)}
      </strong>
      . Chỗ chưa được giữ: {step} xong, bạn bấm Giữ chỗ.
    </p>
  );
}
