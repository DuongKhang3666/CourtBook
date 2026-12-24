'use client';

// The frame of the pages about one venue: name, approval status and the tabs
import type { OwnerVenue } from '@courtbook/shared';
import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, use } from 'react';
import { ErrorState } from '@/components/error-state';
import { PageMessage } from '@/components/page-message';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { VenueStatusBadge } from '@/components/venue-status-badge';
import { ApiError } from '@/lib/api';
import { useOwnerVenue } from '@/lib/owner/api';

const VenueContext = createContext<OwnerVenue | null>(null);

/** The venue of the page. Only inside VenueShell, which renders nothing else until it is here. */
export const useVenue = () => use(VenueContext)!;

const TABS = [
  { path: '', label: 'Thông tin' },
  { path: '/courts', label: 'Sân' },
  { path: '/prices', label: 'Bảng giá' },
];

export function VenueShell({ id, children }: { id: string; children: React.ReactNode }) {
  const query = useOwnerVenue(id);
  const pathname = usePathname();
  const venue = query.data;
  const base = `/owner/venues/${id}`;

  const back = (
    <Link
      href="/owner/venues"
      className={buttonVariants({ variant: 'link', className: 'self-start px-0' })}
    >
      Cơ sở của tôi
    </Link>
  );

  if (!venue) {
    // Someone else's venue looks the same as one that does not exist
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <PageMessage title="Không tìm thấy cơ sở" actions={back}>
          Cơ sở không tồn tại hoặc thuộc tài khoản khác.
        </PageMessage>
      );
    }
    return (
      <div className="flex flex-col gap-4">
        {back}
        {query.error ? (
          <ErrorState
            message={query.error.message}
            onRetry={() => void query.refetch()}
            pending={query.isFetching}
          />
        ) : (
          <div role="status" className="flex max-w-xl flex-col gap-4">
            <span className="sr-only">Đang tải cơ sở</span>
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-11" />
            <Skeleton className="h-96" />
          </div>
        )}
      </div>
    );
  }

  return (
    <VenueContext value={venue}>
      <div className="flex flex-col gap-5">
        {back}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="type-page-title min-w-0 wrap-anywhere">{venue.name}</h1>
          <VenueStatusBadge status={venue.status} />
        </div>
        {venue.status === 'PENDING_APPROVAL' && (
          <p>Quản trị viên chưa duyệt nên khách chưa nhìn thấy cơ sở này.</p>
        )}
        {venue.status === 'REJECTED' && (
          <div className="flex max-w-xl flex-col gap-1 rounded-lg border-2 border-destructive bg-card p-4">
            <p className="font-medium">Cơ sở bị từ chối.</p>
            <p className="wrap-anywhere whitespace-pre-line">Lý do: {venue.rejectionReason}</p>
            <p>
              Sửa xong, vào tab Thông tin và bấm "Lưu và gửi duyệt lại". Chỉ sửa sân hay bảng giá
              thì chưa gửi duyệt lại.
            </p>
          </div>
        )}
        {venue.status === 'ACTIVE' && (
          <Link
            href={`/venues/${venue.slug}`}
            prefetch={false}
            className={buttonVariants({ variant: 'outline', className: 'self-start' })}
          >
            Xem trang khách thấy
          </Link>
        )}
        <nav aria-label="Phần của cơ sở" className="flex gap-1">
          {TABS.map((tab) => (
            <Link
              key={tab.path}
              href={base + tab.path}
              aria-current={pathname === base + tab.path ? 'page' : undefined}
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'flex-1 px-2 aria-[current]:border-2 aria-[current]:border-primary aria-[current]:font-semibold sm:flex-none sm:px-4',
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </VenueContext>
  );
}
