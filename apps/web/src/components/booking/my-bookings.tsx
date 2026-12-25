'use client';

import type { Booking, BookingTab } from '@courtbook/shared';
import Link from 'next/link';
import { RequireAuth } from '@/components/auth/require-auth';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { Pagination } from '@/components/pagination';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { MY_BOOKINGS_PAGE_SIZE, useMyBookings } from '@/lib/booking/api';
import { serverNow } from '@/lib/booking/grid-slots';
import { moneyLines } from '@/lib/booking/money';
import { displayStatus, cancelledText } from '@/lib/booking/status';
import { MY_BOOKING_TABS, myBookingsHref } from '@/lib/booking/tabs';
import {
  formatDate,
  formatMinute,
  formatMoney,
  formatTimeRange,
  vietnamMoment,
} from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { StatusBadge } from './status-badge';

export function MyBookings({ tab, page }: { tab: BookingTab; page: number }) {
  return (
    <div className="flex flex-col gap-5">
      <h1 className="type-page-title">Đơn của tôi</h1>
      <RequireAuth roles={['CUSTOMER']}>
        <nav aria-label="Loại đơn">
          <ul className="flex gap-1">
            {MY_BOOKING_TABS.map((item) => (
              <li key={item.tab} className="flex-1 sm:flex-none">
                <Link
                  href={myBookingsHref(item.tab)}
                  aria-current={item.tab === tab ? 'page' : undefined}
                  className="flex min-h-11 items-center justify-center rounded-lg border-2 border-court-cover bg-card px-4 text-center font-medium aria-[current]:border-ink aria-[current]:bg-ball"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <BookingList tab={tab} page={page} />
      </RequireAuth>
    </div>
  );
}

const EMPTY_TEXT: Record<BookingTab, string> = {
  UPCOMING: 'Bạn chưa đặt sân nào cho thời gian tới.',
  PLAYED: 'Bạn chưa chơi lượt nào đặt qua CourtBook.',
  CANCELLED: 'Không có đơn nào đã hủy hoặc hết hạn.',
};

function BookingList({ tab, page }: { tab: BookingTab; page: number }) {
  const query = useMyBookings(tab, page);
  const tick = useNow(15_000);

  if (!query.data) {
    return query.error ? (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
        pending={query.isFetching}
      />
    ) : (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Đang tải danh sách đơn</span>
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-32" />
        ))}
      </div>
    );
  }

  const { items, total } = query.data;
  if (items.length === 0) {
    return total > 0 ? (
      <EmptyState
        action={
          <Link href={myBookingsHref(tab)} className={buttonVariants()}>
            Về trang đầu
          </Link>
        }
      >
        Danh sách không dài đến trang {page}.
      </EmptyState>
    ) : (
      <EmptyState
        action={
          <Link href="/venues" className={buttonVariants()}>
            Tìm sân
          </Link>
        }
      >
        {EMPTY_TEXT[tab]}
      </EmptyState>
    );
  }

  return (
    <>
      <ul className="grid gap-3 md:grid-cols-2">
        {items.map((booking) => (
          <li key={booking.id}>
            <BookingCard
              booking={booking}
              now={serverNow(booking.serverTime, query.dataUpdatedAt, tick)}
            />
          </li>
        ))}
      </ul>
      <Pagination
        page={page}
        pageCount={Math.ceil(total / MY_BOOKINGS_PAGE_SIZE)}
        hrefFor={(target) => myBookingsHref(tab, target)}
      />
    </>
  );
}

function BookingCard({ booking, now }: { booking: Booking; now: number }) {
  const status = displayStatus(booking, now);
  return (
    // The link on the name is stretched over the whole card
    <article className="relative flex h-full flex-col gap-2 rounded-lg border border-court-cover bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="type-section-title tabular-nums">
          {formatTimeRange(booking.startAt, booking.endAt)}
          <span className="type-body ml-2 font-normal">
            {formatDate(vietnamMoment(booking.startAt).date)}
          </span>
        </p>
        <StatusBadge status={status} />
      </div>
      <h2 className="font-semibold wrap-anywhere">
        <Link
          href={`/me/bookings/${booking.id}`}
          prefetch={false}
          className="after:absolute after:inset-0 hover:underline"
        >
          {booking.venue.name}
        </Link>
      </h2>
      <p className="type-caption wrap-anywhere text-muted-foreground">
        {booking.court.name}, {booking.venue.district}. Mã đơn {booking.code}
      </p>
      <p className="tabular-nums">
        Tổng tiền <strong className="font-semibold">{formatMoney(booking.totalAmount)}</strong>
      </p>
      {status === 'CANCELLED' && (
        <p className="type-caption line-clamp-3 wrap-anywhere">
          {cancelledText(booking)}
          {booking.cancelReason && `. Lý do: ${booking.cancelReason}`}
        </p>
      )}
      <p className="type-caption tabular-nums">{moneyLines(booking, status).join(' ')}</p>
      {status === 'PENDING_PAYMENT' && booking.holdExpiresAt && (
        <p className="type-caption font-medium text-warning tabular-nums">
          Giữ chỗ đến {formatMinute(vietnamMoment(booking.holdExpiresAt).minute)}
        </p>
      )}
    </article>
  );
}
