'use client';

// Where VNPay sends the customer back (spec 12.4). The page never decides that something was paid:
// it asks the API what the booking is, and only a confirmed booking is called booked.
import type { Booking } from '@courtbook/shared';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';
import { BookingError, BookingSkeleton } from '@/components/booking/booking-states';
import { HoldCountdown } from '@/components/booking/hold-countdown';
import { PayDeposit } from '@/components/booking/pay-deposit';
import { ErrorState } from '@/components/error-state';
import { PageMessage } from '@/components/page-message';
import { Button, buttonVariants } from '@/components/ui/button';
import { useBooking, useVnpayReturn } from '@/lib/booking/api';
import { serverNow } from '@/lib/booking/grid-slots';
import { MANUAL_REFUND_NOTE, moneyLines, moneyOf } from '@/lib/booking/money';
import { venueHref } from '@/lib/booking/params';
import { displayStatus, STATUS_LABELS } from '@/lib/booking/status';
import { formatDate, formatMinute, formatTimeRange, vietnamMoment } from '@/lib/format';
import { isUnsettled, paymentResult } from '@/lib/payment/result';
import { readResultAddress, watchHref, type ReturnedBooking } from '@/lib/payment/result-address';
import { useNow } from '@/lib/use-now';

const POLL_MS = 2_000;
const PATIENCE_MS = 30_000;

const myBookings = (variant: 'default' | 'outline' = 'default') => (
  <Link href="/me/bookings" className={buttonVariants({ variant })}>
    Đơn của tôi
  </Link>
);

export function PaymentResultView() {
  const params = useSearchParams();
  const address = readResultAddress(params);

  if (address.step === 'read') {
    return <ReadingReturn query={params.toString()} cancelledAtVnpay={address.cancelledAtVnpay} />;
  }
  if (address.step === 'none') {
    return (
      <PageMessage title="Chưa có kết quả nào để xem" actions={myBookings()}>
        Trang này hiện ra sau khi bạn thanh toán ở VNPay. Tiền cọc của từng đơn xem trong Đơn của
        tôi.
      </PageMessage>
    );
  }
  return (
    <RequireAuth roles={['CUSTOMER']}>
      <Watching key={`${address.bookingId} ${address.txnRef}`} {...address} />
    </RequireAuth>
  );
}

/** Turns the address VNPay made into our own, short one. Works without being signed in. */
function ReadingReturn({ query, cancelledAtVnpay }: { query: string; cancelledAtVnpay: boolean }) {
  const answer = useVnpayReturn(query);
  const { data } = answer;

  useEffect(() => {
    if (!data?.bookingId) return;
    const href = watchHref({
      bookingId: data.bookingId,
      txnRef: data.txnRef,
      reportedPaid: data.reportedSuccess,
      cancelledAtVnpay,
    });
    // Replaces the entry, so VNPay's parameters also leave the history
    window.history.replaceState(null, '', href);
  }, [data, cancelledAtVnpay]);

  if (!data && answer.error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <h1 className="type-page-title">Chưa đọc được kết quả thanh toán</h1>
        <ErrorState
          message={answer.error.message}
          onRetry={() => void answer.refetch()}
          pending={answer.isFetching}
        />
        {myBookings('outline')}
      </div>
    );
  }
  if (data && !data.bookingId) {
    return (
      <PageMessage
        title={data.signatureValid ? 'Không tìm thấy lần thanh toán này' : 'Đường dẫn không hợp lệ'}
        actions={myBookings()}
      >
        {data.signatureValid
          ? 'Hệ thống không có giao dịch này.'
          : 'Đường dẫn bị thiếu hoặc đã bị đổi nên không đọc được kết quả.'}{' '}
        Mở Đơn của tôi để biết đơn của bạn đã được trả cọc chưa.
      </PageMessage>
    );
  }
  return (
    <div role="status">
      <span className="sr-only">Đang đọc kết quả thanh toán</span>
      <BookingSkeleton />
    </div>
  );
}

function Watching({ bookingId, txnRef, reportedPaid, cancelledAtVnpay }: ReturnedBooking) {
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);
  const tick = useNow(1000);
  const attemptIn = (booking: Booking) =>
    booking.payments.find((payment) => payment.txnRef === txnRef);

  const query = useBooking(bookingId, (booking) => {
    const attempt = attemptIn(booking);
    const result = paymentResult(booking.status, attempt, reportedPaid);
    return patient && isUnsettled(result, attempt) ? POLL_MS : false;
  });
  const { refetch } = query;
  const reload = useCallback(() => void refetch(), [refetch]);

  const booking = query.data;
  const now = booking ? serverNow(booking.serverTime, query.dataUpdatedAt, tick) : 0;
  const status = booking && displayStatus(booking, now);
  const holdEnded = booking?.status === 'PENDING_PAYMENT' && status === 'EXPIRED';
  useEffect(() => {
    if (holdEnded) reload();
  }, [holdEnded, reload]);

  if (!booking || !status) {
    return query.error ? (
      <BookingError error={query.error} onRetry={reload} pending={query.isFetching} />
    ) : (
      <BookingSkeleton />
    );
  }

  const attempt = attemptIn(booking);
  const result = paymentResult(status, attempt, reportedPaid);
  const slow = result === 'confirming' && !patient;
  const { date } = vietnamMoment(booking.startAt);
  const money = moneyLines(booking, status);
  const view = (variant: 'default' | 'outline' = 'default') => (
    <Link href={`/me/bookings/${booking.id}`} className={buttonVariants({ variant })}>
      Xem đơn
    </Link>
  );
  // Only while the booking is on hold
  const payAgain = () => {
    const holdLeft = Date.parse(booking.holdExpiresAt!) - now;
    return (
      <>
        <div className="w-full">
          <HoldCountdown remaining={holdLeft} until={booking.holdExpiresAt!} />
        </div>
        <PayDeposit
          bookingId={booking.id}
          amount={booking.depositAmount}
          holdLeft={holdLeft}
          label="Thanh toán lại"
          onStale={reload}
        />
        {view('outline')}
      </>
    );
  };
  const moneyBlock = (
    <div className="flex flex-col gap-1 font-medium tabular-nums">
      {money.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {moneyOf(booking.payments).refundPending > 0 && (
        <p className="type-caption font-normal text-muted-foreground">{MANUAL_REFUND_NOTE}</p>
      )}
    </div>
  );

  const titles = {
    confirming: slow ? 'Chưa có kết quả thanh toán' : 'Đang xác nhận thanh toán',
    confirmed: 'Đã đặt sân',
    failed: cancelledAtVnpay ? 'Bạn đã hủy thanh toán' : 'Thanh toán chưa thành công',
    expired: 'Đã hết thời gian giữ chỗ',
    refund: 'Bạn sẽ được hoàn tiền',
    refunded: 'Tiền đã được hoàn',
    cancelled: 'Đơn đã hủy',
    past: `Đơn này: ${STATUS_LABELS[status].toLowerCase()}`,
  };

  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      {/* Read out when polling changes the title. On the h1 itself this would hide the heading */}
      <div role="status">
        <h1 className="type-page-title">{titles[result]}</h1>
      </div>

      {result === 'confirming' && !slow && (
        <p className="flex items-center gap-2">
          <LoaderCircle
            aria-hidden="true"
            className="size-5 shrink-0 motion-safe:animate-spin"
            strokeWidth={1.75}
          />
          Bạn chưa cần thanh toán lại.
        </p>
      )}
      {slow && (
        <>
          <p>VNPay chưa gửi kết quả. Đơn sẽ tự cập nhật trong Đơn của tôi.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={reload} disabled={query.isFetching} focusableWhenDisabled>
              {query.isFetching ? 'Đang kiểm tra…' : 'Kiểm tra lại'}
            </Button>
            {myBookings('outline')}
          </div>
        </>
      )}

      {result === 'confirmed' && (
        <>
          <dl className="grid w-full grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Mã đơn</dt>
            <dd className="font-semibold tabular-nums">{booking.code}</dd>
            <dt className="text-muted-foreground">Giờ</dt>
            <dd className="tabular-nums">
              {formatTimeRange(booking.startAt, booking.endAt)}, {formatDate(date)}
            </dd>
            <dt className="text-muted-foreground">Sân</dt>
            <dd className="wrap-anywhere">
              {booking.court.name}, {booking.venue.name}
            </dd>
            <dt className="text-muted-foreground">Địa chỉ</dt>
            <dd className="wrap-anywhere">
              {booking.venue.address}, {booking.venue.district}, {booking.venue.city}
            </dd>
          </dl>
          {moneyBlock}
          {view()}
        </>
      )}

      {result === 'failed' && (
        <>
          <p>
            Đơn chưa được trả cọc. Chỗ được giữ đến{' '}
            {formatMinute(vietnamMoment(booking.holdExpiresAt!).minute)}.
          </p>
          {payAgain()}
        </>
      )}

      {result === 'expired' && (
        <>
          <p>Chỗ không còn được giữ nữa. Giờ này có thể vẫn còn trống nếu bạn đặt lại.</p>
          {moneyBlock}
          <Link
            href={venueHref(booking.venue.slug, { date, courtId: booking.court.id })}
            className={buttonVariants()}
          >
            Chọn giờ khác
          </Link>
        </>
      )}

      {/* VNPay has the money but it cannot count. The API does not say why, nor does this page */}
      {result === 'refund' &&
        (status === 'PENDING_PAYMENT' ? (
          <>
            <p>
              Khoản thanh toán này chưa được chấp nhận, bạn sẽ được hoàn 100%. Chỗ vẫn đang được
              giữ, bạn có thể thanh toán lại.
            </p>
            {moneyBlock}
            {payAgain()}
          </>
        ) : (
          <>
            <p>Khoản tiền này không dùng được cho đơn, bạn sẽ được hoàn 100%.</p>
            {moneyBlock}
            {view()}
          </>
        ))}

      {(result === 'refunded' || result === 'cancelled' || result === 'past') && (
        <>
          <p>
            Đơn {booking.code}, {formatDate(date)} tại {booking.venue.name}.
          </p>
          {moneyBlock}
          {view()}
        </>
      )}

      {query.isError && (
        <p role="alert" className="text-destructive">
          Không kiểm tra được: {query.error.message}
        </p>
      )}
    </div>
  );
}
