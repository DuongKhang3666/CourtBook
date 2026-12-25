'use client';

// The summary and the button that stay at the bottom of the screen while a time is being picked
// (spec 12.3). Only shows: the decisions are made by BookingPanel.
import { HOLD_MINUTES, type QuoteResponse, type User } from '@courtbook/shared';
import { cn } from 'cn';
import { CircleAlert, LoaderCircle, Minus, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { ROLE_LABELS } from '@/components/layout/nav-items';
import type { HoldProblem } from '@/lib/booking/hold-problem';
import { formatDuration, formatMoney } from '@/lib/format';
import { useRoomForBar } from './use-room-for-bar';

export type BarSelection = {
  courtName: string;
  /** "T5 24/12" */
  day: string;
  /** "18:00–19:30", or "từ 18:00" while the grid is not there yet */
  time: string;
};

export type BarOrder = {
  minutes: number;
  /** Sum of the cell prices, until the API has answered */
  estimate: number;
  /** The total first shown for this time */
  previousTotal?: number;
  quote?: QuoteResponse;
  quoteError?: string;
  onRetryQuote: () => void;
  onShorter?: () => void;
  onLonger?: () => void;
  onClear: () => void;
};

export type BarAction = {
  user: User | null | undefined;
  userFailed: boolean;
  onRetryUser: () => void;
  /** True from the click until the next page is there */
  holding: boolean;
  onHold: () => void;
};

export function BookingBar({
  selection,
  order,
  action,
  problem,
  notice,
  loginHref,
  pinned,
}: {
  pinned: boolean;
  selection?: BarSelection;
  order?: BarOrder;
  action: BarAction;
  problem: HoldProblem | null;
  notice?: React.ReactNode;
  loginHref: string;
}) {
  const bar = useRoomForBar<HTMLElement>(pinned, 'bottom');

  return (
    <section
      aria-label="Đặt sân"
      ref={bar}
      data-sticky-bar=""
      // Sticks to the bottom of the screen for as long as the grid is around it. Not on a very low
      // window (phone on its side, or 200% zoom): there it would cover most of the grid
      className={cn(
        '-mx-4 flex flex-col gap-2 border-t border-court-cover bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-lg md:mx-0 md:gap-3 md:rounded-lg md:border md:p-4',
        pinned && 'sticky bottom-0 z-40 [@media(max-height:32rem)]:static',
      )}
    >
      {problem && (
        <div role="alert" className="flex items-start gap-2 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
          <div className="flex flex-col items-start">
            <p>{problem.message}</p>
            {problem.link && (
              <Link
                href={problem.link === 'LOGIN' ? loginHref : '/me/bookings'}
                className={buttonVariants({ variant: 'link', className: 'px-0' })}
              >
                {problem.link === 'LOGIN' ? 'Đăng nhập lại' : 'Xem Đơn của tôi'}
              </Link>
            )}
          </div>
        </div>
      )}
      {notice && <div className="type-caption">{notice}</div>}
      {/* Stacked on a phone, one line on a wide screen so that it hides less of the grid */}
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-6">
        {selection && (
          <div className="flex items-center justify-between gap-2 md:justify-start md:gap-4">
            <p className="min-w-0">
              <span className="type-caption line-clamp-2 wrap-anywhere">
                {selection.courtName}, {selection.day}
              </span>
              <strong className="type-section-title whitespace-nowrap tabular-nums">
                {selection.time}
              </strong>
            </p>
            {order && <Stepper order={order} />}
          </div>
        )}
        {order && (
          <>
            <Amounts order={order} />
            <Action action={action} />
          </>
        )}
      </div>
    </section>
  );
}

function Stepper({ order }: { order: BarOrder }) {
  return (
    <div role="group" aria-label="Thời lượng" className="flex shrink-0 items-center">
      <Button
        variant="outline"
        size="icon"
        aria-label="Bớt 30 phút"
        disabled={!order.onShorter}
        focusableWhenDisabled
        onClick={order.onShorter}
      >
        <Minus aria-hidden="true" strokeWidth={1.75} />
      </Button>
      <span className="w-14 text-center font-medium tabular-nums">
        {formatDuration(order.minutes)}
      </span>
      <Button
        variant="outline"
        size="icon"
        aria-label="Thêm 30 phút"
        disabled={!order.onLonger}
        focusableWhenDisabled
        onClick={order.onLonger}
      >
        <Plus aria-hidden="true" strokeWidth={1.75} />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Bỏ chọn" onClick={order.onClear}>
        <X aria-hidden="true" strokeWidth={1.75} />
      </Button>
    </div>
  );
}

/**
 * The total is known from the grid at once. The deposit rule belongs to the API, so until the
 * quote arrives the page says it is working rather than guessing.
 */
function Amounts({ order }: { order: BarOrder }) {
  const { quote, quoteError, estimate, previousTotal = estimate } = order;
  const total = quote?.totalAmount ?? estimate;
  const waiting = quoteError ? 'Chưa tính được' : 'Đang tính…';
  const rows = [
    [quote ? 'Tổng tiền' : 'Tạm tính', formatMoney(total)],
    ['Cọc trả online', quote ? formatMoney(quote.depositAmount) : waiting],
    ['Trả tại sân', quote ? formatMoney(quote.payAtVenueAmount) : waiting],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dl className="flex flex-wrap justify-between gap-x-3 md:justify-start md:gap-x-8">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="type-caption text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {/* Always there, so that a screen reader hears the sentence when it appears */}
      <p role="status" className="type-caption font-medium text-warning empty:sr-only">
        {total !== previousTotal &&
          `Giá vừa thay đổi: từ ${formatMoney(previousTotal)} thành ${formatMoney(total)}.`}
      </p>
      {quoteError && (
        <p className="type-caption flex flex-wrap items-center gap-x-2">
          {quoteError}
          <Button variant="link" className="px-0" onClick={order.onRetryQuote}>
            Tính lại
          </Button>
        </p>
      )}
    </div>
  );
}

function Action({ action }: { action: BarAction }) {
  const { user, userFailed, holding, onHold } = action;

  if (user && user.role !== 'CUSTOMER') {
    return (
      <p>
        Tài khoản {ROLE_LABELS[user.role].toLowerCase()} không đặt được sân. Đăng xuất rồi đăng nhập
        bằng tài khoản khách để đặt.
      </p>
    );
  }
  if (user === undefined && userFailed) {
    return (
      <p className="flex flex-wrap items-center gap-2">
        Chưa kiểm tra được đăng nhập.
        <Button variant="outline" onClick={action.onRetryUser}>
          Thử lại
        </Button>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <Button
        className="w-full data-disabled:bg-primary-hover data-disabled:opacity-100 md:w-56"
        disabled={holding || user === undefined}
        focusableWhenDisabled
        onClick={onHold}
      >
        {holding && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
        {holding ? 'Đang giữ chỗ…' : 'Giữ chỗ'}
      </Button>
      <p className="type-caption text-muted-foreground md:max-w-56">
        {user === null
          ? 'Bạn đăng nhập ở bước sau, giờ đã chọn vẫn giữ nguyên.'
          : `Chỗ được giữ ${HOLD_MINUTES} phút. Chưa trừ tiền.`}
      </p>
    </div>
  );
}
