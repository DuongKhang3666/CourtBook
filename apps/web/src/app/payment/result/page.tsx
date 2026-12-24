import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BookingSkeleton } from '@/components/booking/booking-states';
import { PaymentResultView } from '@/components/payment/payment-result';

export const metadata: Metadata = { title: 'Kết quả thanh toán', robots: { index: false } };

// Everything here depends on the address in the browser, so only the skeleton is rendered ahead
export default function PaymentResultPage() {
  return (
    <Suspense fallback={<BookingSkeleton />}>
      <PaymentResultView />
    </Suspense>
  );
}
