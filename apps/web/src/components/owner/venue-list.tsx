'use client';

import type { OwnerVenueListResponse } from '@courtbook/shared';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { VenueStatusBadge } from '@/components/venue-status-badge';
import { useOwnerVenues } from '@/lib/owner/api';

export function OwnerVenueList() {
  const query = useOwnerVenues();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="type-page-title">Cơ sở của tôi</h1>
        <Link href="/owner/venues/new" prefetch={false} className={buttonVariants()}>
          <Plus aria-hidden="true" strokeWidth={1.75} />
          Thêm cơ sở
        </Link>
      </div>
      {query.data ? (
        <Venues items={query.data.items} />
      ) : query.error ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
          pending={query.isFetching}
        />
      ) : (
        <div role="status" className="grid gap-3 md:grid-cols-2">
          <span className="sr-only">Đang tải danh sách cơ sở</span>
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      )}
    </div>
  );
}

function Venues({ items }: { items: OwnerVenueListResponse['items'] }) {
  if (items.length === 0) {
    return (
      <EmptyState>
        Bạn chưa có cơ sở nào. Bấm "Thêm cơ sở" để bắt đầu; quản trị viên duyệt rồi khách mới nhìn
        thấy.
      </EmptyState>
    );
  }
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {items.map((venue) => (
        <li key={venue.id}>
          {/* The link on the name is stretched over the whole card */}
          <article className="relative flex h-full flex-col gap-2 rounded-lg border border-court-cover bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="type-section-title min-w-0 wrap-anywhere">
                <Link
                  href={`/owner/venues/${venue.id}`}
                  prefetch={false}
                  className="after:absolute after:inset-0 hover:underline"
                >
                  {venue.name}
                </Link>
              </h2>
              <VenueStatusBadge status={venue.status} />
            </div>
            <p className="type-caption wrap-anywhere text-muted-foreground">
              {venue.address}, {venue.district}, {venue.city}
            </p>
            {venue.status === 'REJECTED' && venue.rejectionReason && (
              <p className="type-caption wrap-anywhere whitespace-pre-line text-destructive">
                Lý do từ chối: {venue.rejectionReason}
              </p>
            )}
          </article>
        </li>
      ))}
    </ul>
  );
}
