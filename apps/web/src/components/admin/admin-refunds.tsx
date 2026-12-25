'use client';

// Money to give back. The admin sends it at the bank or at VNPay, then records it here.
import type { AdminRefund, AdminRefundListResponse } from '@courtbook/shared';
import { cn } from 'cn';
import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { FormError } from '@/components/form/form-error';
import { Pagination } from '@/components/pagination';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminRefunds, useCompleteRefund } from '@/lib/admin/api';
import { parseRefunds, REFUND_TABS, refundsHref, type RefundTab } from '@/lib/admin/refunds-url';
import { ApiError } from '@/lib/api';
import { STATUS_LABELS } from '@/lib/booking/status';
import {
  formatDate,
  formatDeadline,
  formatMoney,
  formatTimeRange,
  telHref,
  vietnamMoment,
} from '@/lib/format';
import { useSingleFlight } from '@/lib/forms/single-flight';

const EMPTY_TEXT: Record<RefundTab, string> = {
  pending: 'Không có khoản nào đang chờ hoàn.',
  done: 'Chưa có khoản nào đã hoàn.',
  all: 'Chưa có khoản hoàn tiền nào.',
};

/** VNPay took the money but suspects fraud (spec 6.2). */
const suspected = (refund: AdminRefund) => refund.responseCode === '07';

export function AdminRefunds() {
  const { tab, page } = parseRefunds(useSearchParams());
  const query = useAdminRefunds(REFUND_TABS.find((item) => item.slug === tab)!.status, page);
  const complete = useCompleteRefund();
  const once = useSingleFlight();
  const [chosen, setChosen] = useState<AdminRefund | null>(null);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // The button that had the focus is gone with its row
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  function close() {
    setChosen(null);
    setFailure(null);
  }

  async function send(refund: AdminRefund) {
    setFailure(null);
    try {
      await complete.mutateAsync(refund.paymentId);
      close();
      setNotice(
        `Đã ghi nhận hoàn ${formatMoney(refund.refundAmount)} cho ${refund.customer.fullName}.`,
      );
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Not waiting any more: say so and show the list as it is now
      if (error.status === 409 || error.status === 404) {
        close();
        setNotice(error.message);
      } else setFailure(error);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="type-page-title">Hoàn tiền</h1>
      <nav aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-2">
        {REFUND_TABS.map((item) => (
          <Link
            key={item.slug}
            href={refundsHref(item.slug)}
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
        className="font-medium wrap-anywhere empty:sr-only"
      >
        {notice}
      </p>
      {query.data ? (
        <Refunds data={query.data} tab={tab} onSend={setChosen} />
      ) : query.error ? (
        <ErrorState
          message={query.error.message}
          onRetry={() => void query.refetch()}
          pending={query.isFetching}
        />
      ) : (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Đang tải các khoản hoàn tiền</span>
          <Skeleton className="h-11" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}
      <ConfirmDialog
        open={chosen !== null}
        title={chosen ? `Đã chuyển ${formatMoney(chosen.refundAmount)} cho khách?` : ''}
        confirmLabel="Đã chuyển tiền"
        pending={complete.isPending}
        onCancel={close}
        onConfirm={() => chosen && void once(() => send(chosen))}
      >
        {chosen && (
          <>
            <p>
              <strong>Nút này không tự chuyển tiền.</strong> Hãy chuyển{' '}
              {formatMoney(chosen.refundAmount)} cho {chosen.customer.fullName} trước, rồi mới xác
              nhận.
            </p>
            <p>
              Đơn {chosen.booking.code}, mã giao dịch VNPay {chosen.providerTxnNo ?? 'không có'}.
            </p>
            {suspected(chosen) && <p>VNPay nghi ngờ giao dịch này (mã 07).</p>}
            <p>Không hoàn tác được: khách sẽ thấy khoản này là đã hoàn.</p>
          </>
        )}
        {failure && <FormError error={failure} />}
      </ConfirmDialog>
    </div>
  );
}

function Refunds({
  data,
  tab,
  onSend,
}: {
  data: AdminRefundListResponse;
  tab: RefundTab;
  onSend: (refund: AdminRefund) => void;
}) {
  if (data.items.length === 0) {
    return (
      <EmptyState
        action={
          data.page > 1 && (
            <Link href={refundsHref(tab)} className={buttonVariants()}>
              Về trang đầu
            </Link>
          )
        }
      >
        {data.page > 1 ? 'Trang này không còn khoản nào.' : EMPTY_TEXT[tab]}
      </EmptyState>
    );
  }

  const cell = 'border-b border-court-cover p-2 text-left align-top';
  return (
    <>
      <table className="w-full table-auto border-collapse rounded-lg bg-card">
        <thead>
          <tr>
            <th scope="col" className={cell}>
              Khách và đơn
            </th>
            <th scope="col" className={`${cell} hidden md:table-cell`}>
              Giao dịch VNPay
            </th>
            <th scope="col" className={cell}>
              Tiền hoàn
            </th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((refund) => (
            <RefundRow key={refund.paymentId} refund={refund} cell={cell} onSend={onSend} />
          ))}
        </tbody>
      </table>
      <Pagination
        page={data.page}
        pageCount={Math.ceil(data.total / data.limit)}
        hrefFor={(page) => refundsHref(tab, page)}
      />
    </>
  );
}

function RefundRow({
  refund,
  cell,
  onSend,
}: {
  refund: AdminRefund;
  cell: string;
  onSend: (refund: AdminRefund) => void;
}) {
  const { booking, customer } = refund;
  const day = formatDate(vietnamMoment(booking.startAt).date);
  const transaction = (
    <>
      <p>
        Mã giao dịch VNPay:{' '}
        <span className="font-medium tabular-nums">{refund.providerTxnNo ?? 'không có'}</span>
      </p>
      <p className="text-muted-foreground">Mã tham chiếu: {refund.txnRef}</p>
      {refund.paidAt && (
        <p className="text-muted-foreground">Trả lúc {formatDeadline(refund.paidAt)}</p>
      )}
    </>
  );

  return (
    <tr>
      <td className={`${cell} wrap-anywhere`}>
        {suspected(refund) && (
          <p className="type-caption mb-1 inline-flex items-center gap-1 rounded-md border border-warning px-2 py-0.5 font-medium text-warning">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            VNPay nghi ngờ giao dịch
          </p>
        )}
        <p className="font-semibold">{customer.fullName}</p>
        <a
          href={telHref(customer.phone)}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
        >
          {customer.phone}
        </a>
        <p className="type-caption">{customer.email}</p>
        <p className="type-caption text-muted-foreground">
          Đơn {booking.code} ({STATUS_LABELS[booking.status].toLowerCase()}):{' '}
          {formatTimeRange(booking.startAt, booking.endAt)}, {day}, {booking.courtName},{' '}
          {booking.venueName}
        </p>
        <div className="type-caption mt-2 md:hidden">{transaction}</div>
      </td>
      <td className={`${cell} type-caption hidden wrap-anywhere md:table-cell`}>{transaction}</td>
      <td className={cell}>
        <div className="flex flex-col items-start gap-1">
          <p className="font-semibold tabular-nums">{formatMoney(refund.refundAmount)}</p>
          <p className="type-caption text-muted-foreground tabular-nums">
            trên {formatMoney(refund.amount)} đã trả
          </p>
          {refund.status === 'REFUNDED' ? (
            <p className="type-caption font-medium">
              Đã hoàn{refund.refundedAt && ` lúc ${formatDeadline(refund.refundedAt)}`}
              {refund.refundedBy && ` bởi ${refund.refundedBy}`}
            </p>
          ) : (
            <Button variant="outline" className="px-3" onClick={() => onSend(refund)}>
              Đã chuyển tiền
              <span className="sr-only">
                {' '}
                cho đơn {booking.code} ({formatMoney(refund.refundAmount)})
              </span>
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}
