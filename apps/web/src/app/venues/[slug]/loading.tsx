import { Skeleton } from '@/components/ui/skeleton';
import { WakingNotice } from '@/components/waking-notice';

/** Same boxes as the venue page. */
export default function VenueLoading() {
  return (
    <div className="flex flex-col gap-4 md:gap-8">
      <WakingNotice />
      <span role="status" className="sr-only">
        Đang tải thông tin cơ sở
      </span>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-11 w-32" />
        <Skeleton className="h-9 w-3/4 max-w-md" />
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-3 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-6 lg:grid-cols-[26rem_minmax(0,1fr)]">
        <Skeleton className="aspect-3/2" />
        <div className="flex flex-col gap-3">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-1/3" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="hidden h-7 w-48 md:block" />
        <Skeleton className="h-16" />
        <Skeleton className="h-32" />
      </div>
    </div>
  );
}
