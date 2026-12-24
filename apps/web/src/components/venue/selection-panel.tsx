import type { VenueDetail } from '@courtbook/shared';
import { Phone } from 'lucide-react';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { venueHref, type BookingSelection } from '@/lib/booking/params';
import { formatDateFromToday, formatMinute, telHref } from '@/lib/format';

/**
 * Where the grid of free hours will be (milestone 4). Until then it says so, repeats what was
 * picked and gives the way that works today: calling the venue.
 */
export function SelectionPanel({
  venue,
  selection,
  today,
}: {
  venue: VenueDetail;
  selection: BookingSelection;
  today: string;
}) {
  const { date, courtId, startMinute, endMinute } = selection;
  const court = venue.courts.find((item) => item.id === courtId);
  const time =
    startMinute === undefined
      ? undefined
      : endMinute === undefined
        ? `từ ${formatMinute(startMinute)}`
        : `${formatMinute(startMinute)}–${formatMinute(endMinute)}`;

  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-input bg-card p-4">
      <p role="status" className="wrap-anywhere">
        Bạn đang chọn:{' '}
        <strong className="font-semibold tabular-nums">
          {[formatDateFromToday(date, today), court?.name, time].filter(Boolean).join(', ')}
        </strong>
      </p>
      <p>Web chưa hiện giờ trống và chưa giữ chỗ được. Gọi cơ sở để hỏi giờ và đặt sân.</p>
      <div className="flex flex-wrap items-center gap-2">
        <a href={telHref(venue.phone)} className={buttonVariants()}>
          <Phone aria-hidden="true" strokeWidth={1.75} />
          Gọi {venue.phone}
        </a>
        {court && (
          <Link
            href={venueHref(venue.slug, { date })}
            replace
            scroll={false}
            className={buttonVariants({ variant: 'outline' })}
          >
            Bỏ chọn
          </Link>
        )}
      </div>
    </div>
  );
}
