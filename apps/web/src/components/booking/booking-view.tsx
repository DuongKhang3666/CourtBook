'use client';

// The two pages about one booking: right after holding it (checkout) and from "my bookings"
import type { Booking, PaymentStatus } from '@courtbook/shared';
import Link from 'next/link';
import { useCallback, useEffect } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';
import { buttonVariants } from '@/components/ui/button';
import { useBooking } from '@/lib/booking/api';
import { serverNow } from '@/lib/booking/grid-slots';
import { venueHref } from '@/lib/booking/params';
import { readSeenTotal } from '@/lib/booking/seen-total';
import { displayStatus, cancelledText } from '@/lib/booking/status';
import { formatDeadline, formatMoney, vietnamMoment } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { BookingFacts, CancellationPolicy } from './booking-facts';
import { BookingError, BookingSkeleton } from './booking-states';
import { CancelBooking } from './cancel-booking';
import { HoldCountdown } from './hold-countdown';
import { PayDeposit } from './pay-deposit';
import { StatusBadge } from './status-badge';

export function BookingView({ id, page }: { id: string; page: 'checkout' | 'detail' }) {
  return (
    <RequireAuth roles={['CUSTOMER']}>
      <LoadedBooking id={id} page={page} />
    </RequireAuth>
  );
}

function LoadedBooking({ id, page }: { id: string; page: 'checkout' | 'detail' }) {
  const query = useBooking(id);
  const tick = useNow(1000);

  const booking = query.data;
  const now = booking ? serverNow(booking.serverTime, query.dataUpdatedAt, tick) : 0;
  const status = booking && displayStatus(booking, now);
  const holdEnded = booking?.status === 'PENDING_PAYMENT' && status === 'EXPIRED';

  // The hold just ran out on screen: ask the server what the booking is now
  const { refetch } = query;
  const reload = useCallback(() => void refetch(), [refetch]);
  const refresh = useCallback(async () => {
    const result = await refetch({ throwOnError: true });
    return result.data!;
  }, [refetch]);
  useEffect(() => {
    if (holdEnded) void refetch();
  }, [holdEnded, refetch]);

  if (!booking || !status) {
    return query.error ? (
      <BookingError
        error={query.error}
        onRetry={() => void query.refetch()}
        pending={query.isFetching}
      />
    ) : (
      <BookingSkeleton />
    );
  }

  const held = status === 'PENDING_PAYMENT' && booking.holdExpiresAt;
  // The price can change between the grid and the button. Say so where the new one is shown
  const seenTotal = page === 'checkout' && held ? readSeenTotal(booking.id) : null;
  const remaining = held ? Date.parse(booking.holdExpiresAt!) - now : 0;

  return (
    <div className="flex max-w-xl flex-col gap-5">
      {page === 'detail' && (
        <Link
          href="/me/bookings"
          className={buttonVariants({ variant: 'link', className: 'self-start px-0' })}
        >
          Đơn của tôi
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="type-page-title wrap-anywhere">{titleOf(page, status, booking.code)}</h1>
        <StatusBadge status={status} />
      </div>

      {seenTotal !== null && seenTotal !== booking.totalAmount && (
        <p
          role="alert"
          className="rounded-lg border-2 border-warning bg-card p-4 font-medium text-warning"
        >
          Giá đã đổi trước khi giữ chỗ: tổng tiền từ {formatMoney(seenTotal)} thành{' '}
          {formatMoney(booking.totalAmount)}. Số tiền bên dưới là giá mới.
        </p>
      )}
      {/* On top, so that a phone shows it without scrolling */}
      {held && (
        <HoldCountdown
          remaining={remaining}
          until={booking.holdExpiresAt!}
          deposit={booking.depositAmount}
        >
          {page === 'checkout' ? (
            <>
              {booking.payments[0]?.status === 'PENDING' && (
                <p>Nếu bạn vừa trả xong ở VNPay, hãy đợi đơn cập nhật trước khi thanh toán lại.</p>
              )}
              <PayDeposit
                bookingId={booking.id}
                amount={booking.depositAmount}
                holdLeft={remaining}
                onStale={reload}
              />
            </>
          ) : (
            <Link
              href={`/checkout/${booking.id}`}
              className={buttonVariants({ className: 'w-full sm:w-auto sm:self-start' })}
            >
              Thanh toán cọc {formatMoney(booking.depositAmount)}
            </Link>
          )}
        </HoldCountdown>
      )}
      {status === 'EXPIRED' && (
        <div className="flex flex-col items-start gap-3">
          <p>Chỗ không còn được giữ nữa. Giờ này có thể vẫn còn trống nếu bạn đặt lại.</p>
          <Link
            href={venueHref(booking.venue.slug, {
              date: vietnamMoment(booking.startAt).date,
              courtId: booking.court.id,
            })}
            className={buttonVariants()}
          >
            Chọn giờ khác
          </Link>
        </div>
      )}
      {status === 'CANCELLED' && (
        <p className="wrap-anywhere">
          {cancelledText(booking)}
          {booking.cancelledAt && ` lúc ${formatDeadline(booking.cancelledAt)}`}
          {booking.cancelReason && `. Lý do: ${booking.cancelReason}`}
        </p>
      )}

      <BookingFacts booking={booking} status={status} />
      {page === 'detail' && <Payments booking={booking} />}

      {(status === 'PENDING_PAYMENT' || status === 'CONFIRMED') && (
        <>
          <CancellationPolicy startAt={booking.startAt} now={now} />
          {/* Before the deposit is paid there is nothing to get back, so no sum is shown */}
          {status === 'CONFIRMED' && booking.cancellation && (
            <p>
              Nếu hủy lúc này, bạn được hoàn{' '}
              <strong className="font-semibold tabular-nums">
                {formatMoney(booking.cancellation.refundAmount)}
              </strong>{' '}
              ({booking.cancellation.refundPercent}% tiền cọc đã trả).
            </p>
          )}
        </>
      )}
      <CancelBooking
        booking={booking}
        available={
          (status === 'PENDING_PAYMENT' || status === 'CONFIRMED') &&
          Date.parse(booking.startAt) > now
        }
        refresh={refresh}
      />

      <div className="flex flex-wrap gap-2">
        {page === 'checkout' && (
          <Link href="/me/bookings" className={buttonVariants({ variant: 'outline' })}>
            Đơn của tôi
          </Link>
        )}
        <Link
          href={venueHref(booking.venue.slug, {
            // A day that is over cannot be shown any more
            date:
              Date.parse(booking.startAt) > now ? vietnamMoment(booking.startAt).date : undefined,
            courtId: booking.court.id,
          })}
          className={buttonVariants({ variant: 'outline' })}
        >
          Về trang cơ sở
        </Link>
      </div>
    </div>
  );
}

function titleOf(page: 'checkout' | 'detail', status: Booking['status'], code: string) {
  if (page === 'checkout' && status === 'PENDING_PAYMENT') return 'Đã giữ chỗ';
  if (page === 'checkout' && status === 'EXPIRED') return 'Đã hết thời gian giữ chỗ';
  return `Đơn ${code}`;
}

const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  PENDING: 'Đang chờ',
  SUCCESS: 'Thành công',
  FAILED: 'Không thành công',
  REFUND_PENDING: 'Chờ hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
};

function Payments({ booking }: { booking: Booking }) {
  if (booking.payments.length === 0) return null;
  return (
    <section aria-labelledby="payments" className="flex flex-col gap-2">
      <h2 id="payments" className="type-section-title">
        Thanh toán
      </h2>
      <ul className="flex flex-col gap-2">
        {booking.payments.map((payment) => (
          <li key={payment.id} className="tabular-nums">
            {formatDeadline(payment.createdAt)}: {formatMoney(payment.amount)},{' '}
            {PAYMENT_LABELS[payment.status].toLowerCase()}
            {(payment.status === 'REFUND_PENDING' || payment.status === 'REFUNDED') &&
              ` ${formatMoney(payment.refundAmount)}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
