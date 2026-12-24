import { cn } from 'cn';
import { TriangleAlert } from 'lucide-react';
import { formatCountdown, holdAnnouncement } from '@/lib/booking/status';
import { formatMinute, vietnamMoment } from '@/lib/format';

/** How long the slot is still held (spec 12.4). `remaining` comes from the server clock. */
export function HoldCountdown({ remaining, until }: { remaining: number; until: string }) {
  const urgent = remaining <= 2 * 60_000;
  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-lg border-2 bg-card p-4',
        urgent ? 'border-warning text-warning' : 'border-court-badminton',
      )}
    >
      <p className="flex flex-wrap items-baseline gap-x-2">
        Giữ chỗ còn
        {/* role="timer" is not read out on every tick, the line below speaks at fixed moments */}
        <strong role="timer" className="type-page-title tabular-nums">
          {formatCountdown(remaining)}
        </strong>
        <span className="tabular-nums">(đến {formatMinute(vietnamMoment(until).minute)})</span>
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
    </div>
  );
}
