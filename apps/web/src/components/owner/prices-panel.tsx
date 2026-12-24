'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { EmptyState } from '@/components/empty-state';
import { buttonVariants } from '@/components/ui/button';
import { PriceEditor } from './price-editor';
import { useVenue } from './venue-shell';

export function PricesPanel() {
  const venue = useVenue();
  const chosen = useSearchParams().get('court');
  const court = venue.courts.find((item) => item.id === chosen) ?? venue.courts[0];
  const base = `/owner/venues/${venue.id}`;

  if (!court) {
    return (
      <EmptyState
        action={
          <Link href={`${base}/courts`} className={buttonVariants()}>
            Thêm sân
          </Link>
        }
      >
        Mỗi sân có bảng giá riêng. Thêm sân trước rồi nhập giá.
      </EmptyState>
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      {/* Links, so that the choice stays in the address and leaving an edited list is asked about */}
      <nav aria-label="Chọn sân" className="flex flex-wrap gap-2">
        {venue.courts.map((item) => (
          <Link
            key={item.id}
            href={`${base}/prices?court=${item.id}`}
            replace
            aria-current={item.id === court.id ? 'true' : undefined}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'max-w-full wrap-anywhere aria-[current]:border-2 aria-[current]:border-primary aria-[current]:font-semibold',
            )}
          >
            {item.name}
            {!item.isActive && ' (đã tắt)'}
          </Link>
        ))}
      </nav>
      <PriceEditor key={court.id} venue={venue} court={court} />
    </div>
  );
}
