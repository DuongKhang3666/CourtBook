// Loading and failure of the pages that show one booking
import Link from 'next/link';
import { ErrorState } from '@/components/error-state';
import { PageMessage } from '@/components/page-message';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';

export function BookingSkeleton() {
  return (
    <div role="status" className="flex max-w-xl flex-col gap-4">
      <span className="sr-only">Đang tải đơn đặt sân</span>
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-24" />
      <Skeleton className="h-96" />
    </div>
  );
}

export function BookingError({
  error,
  onRetry,
  pending,
}: {
  error: Error;
  onRetry: () => void;
  pending: boolean;
}) {
  // Someone else's booking looks the same as one that does not exist
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return (
      <PageMessage
        title="Không tìm thấy đơn đặt sân"
        actions={
          <Link href="/me/bookings" className={buttonVariants()}>
            Đơn của tôi
          </Link>
        }
      >
        Đơn không tồn tại hoặc thuộc tài khoản khác.
      </PageMessage>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="type-page-title">Chưa tải được đơn đặt sân</h1>
      <ErrorState message={error.message} onRetry={onRetry} pending={pending} />
    </div>
  );
}
