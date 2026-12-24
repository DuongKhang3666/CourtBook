// The day as a strip of time with its prices (spec 12.5), and the same in words
import { cn } from 'cn';
import { formatMoney, formatShortMoney, formatTimeRangeOfDay } from '@/lib/format';
import type { Stretch } from '@/lib/owner/price-editor';

const LOOKS: Record<Stretch['kind'], string> = {
  price: 'bg-court-badminton text-line',
  gap: 'bg-court-cover bg-hatch text-ink',
  overlap: 'bg-destructive text-destructive-foreground',
};

const textOf = (stretch: Stretch) =>
  stretch.kind === 'price'
    ? `${formatMoney(stretch.pricePerHour)}/giờ`
    : stretch.kind === 'gap'
      ? 'Chưa có giá, khách không đặt được'
      : 'Hai khung giá chồng giờ nhau';

export function PriceTimeline({ stretches }: { stretches: Stretch[] }) {
  return (
    <div className="flex flex-col gap-2">
      {/* The list below says the same in words */}
      <div aria-hidden="true" className="flex h-9 w-full gap-0.5 overflow-hidden">
        {stretches.map((stretch) => (
          <div
            key={stretch.startMinute}
            style={{ flexGrow: stretch.endMinute - stretch.startMinute }}
            className={cn(
              'type-numeric flex min-w-0 basis-0 items-center justify-center overflow-hidden',
              LOOKS[stretch.kind],
            )}
          >
            {stretch.kind === 'price' && formatShortMoney(stretch.pricePerHour)}
          </div>
        ))}
      </div>
      <ul className="flex flex-col gap-1">
        {stretches.map((stretch) => (
          <li
            key={stretch.startMinute}
            className={cn(
              'flex flex-wrap gap-x-2 tabular-nums',
              stretch.kind === 'gap' && 'font-medium text-warning',
              stretch.kind === 'overlap' && 'font-medium text-destructive',
            )}
          >
            <span>{formatTimeRangeOfDay(stretch.startMinute, stretch.endMinute)}</span>
            <span>{textOf(stretch)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
