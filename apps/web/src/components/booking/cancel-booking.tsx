'use client';

// Cancelling a booking (spec 12.4). It cannot be undone, so the dialog says what it costs, and the
// amount is asked from the server once more right before cancelling.
import type { Booking } from '@courtbook/shared';
import { useEffect, useRef, useState } from 'react';
import {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogRoot,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useCancelBooking } from '@/lib/booking/api';
import { cancelErrorMessage, cancelledSummary, cancelWording } from '@/lib/booking/cancel';
import { formatDate, formatTimeRange, vietnamMoment } from '@/lib/format';

export function CancelBooking({
  booking,
  available,
  refresh,
}: {
  booking: Booking;
  /** Whether the booking can be cancelled, as far as the page knows now */
  available: boolean;
  /** Asks for the booking again. Rejects when that fails */
  refresh: () => Promise<Booking>;
}) {
  const cancel = useCancelBooking(booking.id);
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The booking as the API has it after cancelling. Its amounts are the ones told */
  const [cancelled, setCancelled] = useState<Booking | null>(null);
  const pressed = useRef(false);
  const keep = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLParagraphElement>(null);

  const cancellation = available ? booking.cancellation : null;
  const wording = cancellation && cancelWording(booking, cancellation);

  // The button that opened the dialog is gone after cancelling: focus goes to the result
  useEffect(() => {
    if (cancelled) done.current?.focus();
  }, [cancelled]);

  function onOpenChange(next: boolean) {
    if (pressed.current) return;
    setOpen(next);
    if (!next) return;
    setNotice(null);
    // The refund tier may have changed since the page was loaded
    void refresh().catch(() => {});
  }

  async function confirm() {
    if (pressed.current || !cancellation) return;
    pressed.current = true;
    setWorking(true);
    setNotice(null);
    const outcome = await attempt(wording!.confirm);
    pressed.current = false;
    setWorking(false);
    if (typeof outcome === 'string') return setNotice(outcome);
    setCancelled(outcome);
    setOpen(false);
  }

  /** The cancelled booking, or what to tell instead. */
  async function attempt(agreedTo: string): Promise<Booking | string> {
    let fresh: Booking;
    try {
      fresh = await refresh();
    } catch (error) {
      return `Chưa lấy được số tiền mới nhất nên chưa hủy gì cả. ${(error as Error).message}`;
    }
    if (!fresh.cancellation) return 'Đơn này không còn hủy được. Trạng thái đã thay đổi.';
    // Never cancel for a sum other than the one on the button
    if (cancelWording(fresh, fresh.cancellation).confirm !== agreedTo) {
      return 'Mức hoàn vừa thay đổi. Xem số tiền mới rồi xác nhận lại.';
    }
    try {
      return await cancel.mutateAsync();
    } catch (error) {
      // The answer may be all that got lost: ask what became of the booking
      const after = await refresh().catch(() => null);
      if (after?.status === 'CANCELLED') return after;
      return cancelErrorMessage(error as Error & { code?: string });
    }
  }

  if (cancelled) {
    return (
      <p
        ref={done}
        tabIndex={-1}
        role="status"
        className="rounded-lg border-2 border-court-badminton bg-card p-4 font-medium"
      >
        {cancelledSummary(cancelled)}
      </p>
    );
  }
  // Stays while the dialog is open, so that it can say why cancelling no longer works
  if (!cancellation && !open) return null;

  const start = vietnamMoment(booking.startAt);
  return (
    <AlertDialogRoot open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger render={<Button variant="outline" className="sm:self-start" />}>
        Hủy đơn
      </AlertDialogTrigger>
      <AlertDialogContent initialFocus={keep}>
        <AlertDialogTitle className="type-section-title">Hủy đơn {booking.code}?</AlertDialogTitle>
        <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
          <p className="wrap-anywhere">
            {booking.court.name}, {formatTimeRange(booking.startAt, booking.endAt)} ngày{' '}
            {formatDate(start.date)}. Hủy rồi không lấy lại được, giờ này sẽ mở cho người khác đặt.
          </p>
          {wording?.lines.map((line) => (
            <p key={line} className="font-medium">
              {line}
            </p>
          ))}
        </AlertDialogDescription>
        {notice && (
          <p role="alert" className="text-destructive">
            {notice}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={keep}
            variant="outline"
            disabled={working}
            focusableWhenDisabled
            onClick={() => onOpenChange(false)}
          >
            {wording ? 'Giữ đơn' : 'Đóng'}
          </Button>
          {wording && (
            <Button
              variant="destructive"
              disabled={working}
              focusableWhenDisabled
              onClick={() => void confirm()}
            >
              {working ? 'Đang hủy…' : wording.confirm}
            </Button>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialogRoot>
  );
}
