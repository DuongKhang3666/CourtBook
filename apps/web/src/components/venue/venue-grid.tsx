import type { Sport, VenueCard as Venue } from '@courtbook/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { VenueCard } from './venue-card';

const GRID = 'grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3';

export function VenueGrid({
  venues,
  date,
  sport,
}: {
  venues: Venue[];
  date?: string;
  sport?: Sport;
}) {
  return (
    <ul className={GRID}>
      {venues.map((venue, index) => (
        <li key={venue.id} className="min-w-0">
          <VenueCard venue={venue} date={date} sport={sport} eagerImage={index === 0} />
        </li>
      ))}
    </ul>
  );
}

/** The same boxes as the cards, so nothing jumps when they arrive. */
export function VenueGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div role="status">
      <span className="sr-only">Đang tải danh sách cơ sở</span>
      <div className={GRID}>
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="rounded-lg border border-court-cover bg-card">
            <div className="flex gap-3 p-3 sm:flex-col sm:gap-0 sm:p-0">
              <Skeleton className="aspect-3/2 w-24 shrink-0 self-start min-[26rem]:w-28 sm:w-full" />
              <div className="flex flex-1 flex-col gap-2 sm:p-3">
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-5 w-1/3" />
              </div>
            </div>
            <div className="px-3 pb-3">
              <Skeleton className="h-17 rounded-none" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
