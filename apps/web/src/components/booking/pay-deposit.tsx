'use client';

// The button that sends the customer to VNPay (spec 12.4)
import { LoaderCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { usePayDeposit } from '@/lib/booking/api';
import { formatMoney } from '@/lib/format';

/** VNPay needs time for the card and the code: the API gives no link in the last minute. */
export const MIN_TIME_TO_PAY_MS = 60_000;

export function PayDeposit({
  bookingId,
  amount,
  holdLeft,
  label = `Thanh toán cọc ${formatMoney(amount)}`,
  onStale,
}: {
  bookingId: string;
  amount: number;
  /** Milliseconds of the hold that are left, by the server clock */
  holdLeft: number;
  label?: string;
  /** The API refused because the booking is not what this page shows any more */
  onStale: () => void;
}) {
  const pay = usePayDeposit(bookingId);
  const { reset } = pay;
  // Stays locked after success, until the browser has left the page
  const leaving = pay.isPending || pay.isSuccess;
  const tooLate = holdLeft < MIN_TIME_TO_PAY_MS;
  // The button only locks with the next render: a double click would get through before that
  const pressed = useRef(false);

  // "Back" from VNPay can bring this page out of memory exactly as it was left: locked
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      pressed.current = false;
      reset();
      onStale();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [reset, onStale]);

  return (
    <div className="flex flex-col gap-2">
      {pay.error && (
        <p role="alert" className="text-destructive">
          {pay.error.message}
        </p>
      )}
      <Button
        className="w-full data-disabled:bg-primary-hover sm:w-auto sm:self-start"
        disabled={leaving || tooLate}
        focusableWhenDisabled
        onClick={() => {
          if (pressed.current) return;
          pressed.current = true;
          pay.mutate(undefined, {
            onError: (error) => {
              pressed.current = false;
              // 409: the hold ran out, or the booking was paid or cancelled elsewhere
              if ('status' in error && error.status === 409) onStale();
            },
          });
        }}
      >
        {leaving && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
        {leaving ? 'Đang chuyển sang VNPay…' : label}
      </Button>
      {tooLate && (
        <p role="status" className="font-medium text-warning">
          Còn chưa đầy 1 phút giữ chỗ nên không kịp thanh toán. Khi chỗ được bỏ, bạn chọn giờ lại.
        </p>
      )}
      <p className="type-caption text-muted-foreground">
        Bây giờ chỉ trả tiền cọc, phần còn lại trả tại sân. Đây là môi trường thử nghiệm, không trừ
        tiền thật.
      </p>
    </div>
  );
}
