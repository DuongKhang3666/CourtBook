'use client';

// One booking of the calendar: who it is, what is paid where, and what can still be done.
import { OWNER_CANCEL_REFUND_PERCENT, type OwnerBooking } from '@courtbook/shared';
import { Phone } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/booking/status-badge';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Field } from '@/components/form/field';
import { FormError } from '@/components/form/form-error';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import {
  formatDateFromToday,
  formatDeadline,
  formatMoney,
  formatTimeRangeOfDay,
  telHref,
} from '@/lib/format';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useCancelByOwner, useMarkNoShow } from '@/lib/owner/api';
import { canCancel, canMarkNoShow, type PlacedBooking } from '@/lib/owner/calendar';
import { SOURCES } from './calendar-cells';

type Action = 'cancel' | 'no-show';

export function OwnerBookingPanel({
  booking,
  courtName,
  today,
  now,
  onDone,
}: {
  booking: PlacedBooking;
  courtName: string;
  today: string;
  now: number;
  /** Something changed. `message` says what */
  onDone: (message: string, action: Action) => void;
}) {
  const cancel = useCancelByOwner();
  const noShow = useMarkNoShow();
  const once = useSingleFlight();
  const [asking, setAsking] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<ApiError | null>(null);

  const block = booking.source === 'BLOCK';
  const { label: source, icon: Icon } = SOURCES[booking.source];
  const time = formatTimeRangeOfDay(booking.startMinute, booking.endMinute);
  const who = booking.customerName ?? 'khách';

  function close() {
    setAsking(null);
    setFailure(null);
  }

  async function run(action: Action) {
    setFailure(null);
    try {
      if (action === 'cancel') await cancel.mutateAsync({ id: booking.id, reason });
      else await noShow.mutateAsync(booking.id);
      close();
      onDone(
        action === 'no-show'
          ? `Đã đánh dấu ${who} không đến.`
          : block
            ? `Đã mở lại giờ ${time}, ${courtName}.`
            : `Đã hủy đơn ${booking.code}.`,
        action,
      );
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // The calendar is read again in any case, so the buttons follow the new state
      setFailure(error);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
          {block ? source : `Đơn ${source.toLowerCase()}`}
        </span>
        {!block && <StatusBadge status={booking.status} />}
      </p>
      <p className="wrap-anywhere">
        <span className="font-semibold">{time}</span>, {formatDateFromToday(booking.date, today)},{' '}
        {courtName}
      </p>
      {!block && (
        <div className="flex flex-col items-start gap-1">
          <p className="type-section-title wrap-anywhere">{booking.customerName}</p>
          {booking.customerPhone ? (
            <a
              href={telHref(booking.customerPhone)}
              className={buttonVariants({ variant: 'outline' })}
            >
              <Phone aria-hidden="true" strokeWidth={1.75} />
              Gọi {booking.customerPhone}
            </a>
          ) : (
            <p className="type-caption text-muted-foreground">Không có số điện thoại.</p>
          )}
          <p className="type-caption text-muted-foreground">Mã đơn {booking.code}</p>
        </div>
      )}
      {booking.note && <p className="wrap-anywhere">Ghi chú: {booking.note}</p>}
      <MoneyOfBooking booking={booking} />
      {booking.status === 'PENDING_PAYMENT' && booking.holdExpiresAt && (
        <p>
          Khách đang trả tiền nên chưa hủy được. Nếu khách không trả, giờ này tự trống lại lúc{' '}
          {formatDeadline(booking.holdExpiresAt)}.
        </p>
      )}

      {canCancel(booking, now) && (
        <Button variant="destructive" onClick={() => setAsking('cancel')}>
          {block ? 'Mở lại giờ này' : 'Hủy đơn'}
        </Button>
      )}
      {canMarkNoShow(booking, now) && (
        <Button variant="outline" onClick={() => setAsking('no-show')}>
          Đánh dấu không đến
        </Button>
      )}

      <ConfirmDialog
        open={asking === 'cancel'}
        title={block ? `Mở lại giờ ${time}?` : `Hủy đơn của ${who}?`}
        confirmLabel={block ? 'Mở lại' : 'Hủy đơn'}
        destructive
        pending={cancel.isPending}
        onCancel={close}
        onConfirm={() => void once(() => run('cancel'))}
        fields={
          !block && (
            <Field
              label="Lý do (không bắt buộc)"
              // Somebody at the counter has no account to read it in
              hint={booking.source === 'ONLINE' ? 'Khách xem được lý do này.' : undefined}
            >
              {(field) => (
                <Textarea
                  {...field}
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          )
        }
      >
        {block ? (
          <p>
            {courtName} sẽ nhận đặt lại từ {time}, {formatDateFromToday(booking.date, today)}.
          </p>
        ) : (
          <>
            {booking.source === 'ONLINE' && (
              <p>
                Khách được hoàn {OWNER_CANCEL_REFUND_PERCENT}% tiền cọc:{' '}
                <strong>{formatMoney(booking.depositAmount)}</strong>. Admin chuyển tiền thủ công.
              </p>
            )}
            <p>Giờ này trống lại cho người khác đặt. Không hoàn tác được.</p>
          </>
        )}
        {failure && <FormError error={failure} />}
      </ConfirmDialog>

      <ConfirmDialog
        open={asking === 'no-show'}
        title={`${who} không đến?`}
        confirmLabel="Đánh dấu không đến"
        destructive
        pending={noShow.isPending}
        onCancel={close}
        onConfirm={() => void once(() => run('no-show'))}
      >
        {booking.source === 'ONLINE' ? (
          <p>
            Sân giữ tiền cọc <strong>{formatMoney(booking.depositAmount)}</strong>. Doanh thu của
            đơn này chỉ còn tiền cọc, thay vì {formatMoney(booking.totalAmount)}.
          </p>
        ) : (
          <p>
            Đơn tại quầy không có cọc: doanh thu của đơn này thành {formatMoney(0)}, thay vì{' '}
            {formatMoney(booking.totalAmount)}.
          </p>
        )}
        <p>Không hoàn tác được.</p>
        {failure && <FormError error={failure} />}
      </ConfirmDialog>
    </div>
  );
}

function MoneyOfBooking({ booking }: { booking: OwnerBooking }) {
  const { source, status, totalAmount, depositAmount, payAtVenueAmount } = booking;
  if (source === 'BLOCK') return null;
  let text: string;
  if (source === 'WALK_IN') {
    text =
      status === 'NO_SHOW'
        ? `Khách không đến: doanh thu ${formatMoney(0)}.`
        : `Thu tại sân ${formatMoney(totalAmount)}. Không có cọc.`;
  } else if (status === 'PENDING_PAYMENT') {
    text = `Tổng ${formatMoney(totalAmount)}. Khách đang trả cọc ${formatMoney(depositAmount)}.`;
  } else if (status === 'NO_SHOW') {
    text = `Sân giữ tiền cọc ${formatMoney(depositAmount)}.`;
  } else {
    text = `Tổng ${formatMoney(totalAmount)}. Đã cọc online ${formatMoney(depositAmount)}, thu tại sân ${formatMoney(payAtVenueAmount)}.`;
  }
  return <p className="rounded-lg border border-court-cover bg-card p-3">{text}</p>;
}
