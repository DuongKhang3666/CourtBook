import { cn } from 'cn';
import { TriangleAlert } from 'lucide-react';
import { formatCountdown, holdAnnouncement } from '@/lib/booking/status';
import { formatMinute, formatMoney, vietnamMoment } from '@/lib/format';

/**
 * How long the slot is still held (spec 12.4). `remaining` comes from the server clock. With a
 * `deposit` the box says what is left to do, and holds the control that does it (`children`).
 */
export function HoldCountdown({
  remaining,
  until,
  deposit,
  children,
}: {
  remaining: number;
  until: string;
  deposit?: number;
  children?: React.ReactNode;
}) {
  const urgent = remaining <= 2 * 60_000;
  const end = formatMinute(vietnamMoment(until).minute);
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border-2 bg-card p-4',
        urgent ? 'border-warning text-warning' : 'border-court-badminton',
      )}
    >
      {/* First: "held" reads like "done" to someone who has not booked here before */}
      {deposit !== undefined && (
        <p className="font-semibold">
          Trả cọc {formatMoney(deposit)} trước {end} để giữ sân.
        </p>
      )}
      <p className="flex flex-wrap items-baseline gap-x-2">
        Giữ chỗ còn
        {/* role="timer" is not read out on every tick, the line below speaks at fixed moments */}
        <strong role="timer" className="type-page-title tabular-nums">
          {formatCountdown(remaining)}
        </strong>
        {deposit === undefined && <span className="tabular-nums">(đến {end})</span>}
      </p>
      {urgent && (
        <p className="flex items-center gap-2 font-medium">
          <TriangleAlert aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          Sắp hết giờ giữ chỗ.
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {holdAnnouncement(remaining)}
      </p>
      {children}
    </div>
  );
}
