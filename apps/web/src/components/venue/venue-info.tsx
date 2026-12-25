import type { VenueDetail } from '@courtbook/shared';
import { Clock, MapPin, Phone } from 'lucide-react';
import { formatMinute, telHref } from '@/lib/format';

export function VenueInfo({ venue }: { venue: VenueDetail }) {
  const rows = [
    {
      icon: MapPin,
      label: 'Địa chỉ',
      value: `${venue.address}, ${venue.district}, ${venue.city}`,
    },
    {
      icon: Clock,
      label: 'Giờ mở cửa',
      value: `Mở cửa ${formatMinute(venue.openMinute)}–${formatMinute(venue.closeMinute)} mỗi ngày`,
    },
    {
      icon: Phone,
      label: 'Điện thoại',
      value: (
        <a
          href={telHref(venue.phone)}
          className="-my-2.5 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
        >
          {venue.phone}
        </a>
      ),
    },
  ];

  return (
    <dl className="max-md:type-caption flex min-w-0 flex-col gap-1.5 md:gap-3">
      {rows.map(({ icon: Icon, label, value }) => (
        <div key={label} className="flex gap-2 md:gap-3">
          <dt className="shrink-0">
            <Icon aria-hidden="true" className="mt-0.5 size-5" strokeWidth={1.75} />
            <span className="sr-only">{label}</span>
          </dt>
          <dd className="min-w-0 wrap-anywhere tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
