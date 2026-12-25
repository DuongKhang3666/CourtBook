// The customer's own unpaid hold, seen from the grid: the public API says "held", not by whom
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export function OwnHold({ bookingId }: { bookingId: string }) {
  return (
    <>
      <p>Bạn đang giữ giờ này, chưa trả cọc.</p>
      <Link
        href={`/checkout/${bookingId}`}
        className={buttonVariants({ variant: 'link', className: 'px-0' })}
      >
        Thanh toán tiếp
      </Link>
    </>
  );
}
