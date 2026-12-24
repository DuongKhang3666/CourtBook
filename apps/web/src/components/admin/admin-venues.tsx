'use client';

// The venues by approval status; one of them opened shows what to check before deciding
import type { AdminVenue, AdminVenueListResponse } from '@courtbook/shared';
import { cn } from 'cn';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { Pagination } from '@/components/pagination';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { VenueStatusBadge } from '@/components/venue-status-badge';
import { useAdminVenues } from '@/lib/admin/api';
import {
  ADMIN_VENUE_TABS,
  adminVenuesHref,
  parseAdminVenues,
  type AdminVenueTab,
} from '@/lib/admin/venues-url';
import { formatDate, vietnamMoment } from '@/lib/format';
import { VenueReview } from './venue-review';

type Notice = { text: string; failed: boolean };

export function AdminVenues() {
  const router = useRouter();
  const { tab, page, venueId } = parseAdminVenues(useSearchParams());
  const status = ADMIN_VENUE_TABS.find((item) => item.slug === tab)!.status;
  const query = useAdminVenues(status, page);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const opened = query.data?.items.find((venue) => venue.id === venueId);
  const listHref = adminVenuesHref(tab, page);

  // The buttons that had the focus are gone with the decision: continue from what it says
  useEffect(() => {
    if (notice && !venueId) noticeRef.current?.focus();
  }, [notice, venueId]);

  function decided(text: string, failed = false) {
    setNotice({ text, failed });
    router.replace(listHref);
  }

  if (venueId && query.data) {
    return (
      <div className="flex flex-col gap-4">
        <Link
          href={listHref}
          className={buttonVariants({ variant: 'link', className: 'self-start px-0' })}
        >
          Danh sách cơ sở
        </Link>
        {opened ? (
          <VenueReview key={opened.id} venue={opened} onDecided={decided} />
        ) : (
          <EmptyState>Cơ sở này không còn trong danh sách. Hãy quay lại và chọn lại.</EmptyState>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="type-page-title">Duyệt cơ sở</h1>
      <nav aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-2">
        {ADMIN_VENUE_TABS.map((item) => (
          <Link
            key={item.slug}
            href={adminVenuesHref(item.slug)}
            aria-current={item.slug === tab ? 'page' : undefined}
            onClick={() => setNotice(null)}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'aria-[current]:border-2 aria-[current]:border-primary aria-[current]:font-semibold',
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <p
        ref={noticeRef}
        tabIndex={-1}
        role="status"
        className={cn('font-medium wrap-anywhere empty:sr-only', notice?.failed && 'text-warning')}
      >
        {notice?.text}
      </p>
      {query.data ? (
        <VenueTable data={query.data} tab={tab} onOpen={() => setNotice(null)} />
      ) : query.error ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
          pending={query.isFetching}
        />
      ) : (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Đang tải danh sách cơ sở</span>
          <Skeleton className="h-11" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}
    </div>
  );
}

const EMPTY_TEXT: Record<AdminVenueTab, string> = {
  pending: 'Không có cơ sở nào đang chờ duyệt.',
  active: 'Chưa có cơ sở nào đang hoạt động.',
  rejected: 'Không có cơ sở nào bị từ chối.',
  all: 'Chưa có cơ sở nào.',
};

function VenueTable({
  data,
  tab,
  onOpen,
}: {
  data: AdminVenueListResponse;
  tab: AdminVenueTab;
  onOpen: () => void;
}) {
  const pageCount = Math.ceil(data.total / data.limit);

  if (data.items.length === 0) {
    // Also the page after the last one, when its last venue has just been decided on
    return (
      <EmptyState
        action={
          data.page > 1 && (
            <Link href={adminVenuesHref(tab)} className={buttonVariants()}>
              Về trang đầu
            </Link>
          )
        }
      >
        {data.page > 1 ? 'Trang này không còn cơ sở nào.' : EMPTY_TEXT[tab]}
      </EmptyState>
    );
  }

  const cell = 'border-b border-court-cover p-2 text-left align-middle';
  // On a phone the owner and the date move under the name
  const wide = `${cell} hidden md:table-cell`;
  const when = (venue: AdminVenue) => formatDate(vietnamMoment(venue.createdAt).date);

  return (
    <>
      <table className="w-full table-auto border-collapse rounded-lg bg-card">
        <thead>
          <tr>
            <th scope="col" className={cell}>
              Cơ sở
            </th>
            <th scope="col" className={wide}>
              Chủ sân
            </th>
            <th scope="col" className={wide}>
              Ngày tạo
            </th>
            <th scope="col" className={cell}>
              Trạng thái
            </th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((venue) => (
            <tr key={venue.id}>
              <td className={`${cell} wrap-anywhere`}>
                <Link
                  href={adminVenuesHref(tab, data.page, venue.id)}
                  onClick={onOpen}
                  className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {venue.name}
                </Link>
                <p className="type-caption text-muted-foreground">
                  {venue.district}, {venue.city}
                </p>
                <p className="type-caption text-muted-foreground md:hidden">
                  {venue.owner.fullName}, tạo {when(venue)}
                </p>
              </td>
              <td className={`${wide} wrap-anywhere`}>{venue.owner.fullName}</td>
              <td className={`${wide} whitespace-nowrap tabular-nums`}>{when(venue)}</td>
              <td className={cell}>
                <VenueStatusBadge status={venue.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination
        page={data.page}
        pageCount={pageCount}
        hrefFor={(page) => adminVenuesHref(tab, page)}
      />
    </>
  );
}
