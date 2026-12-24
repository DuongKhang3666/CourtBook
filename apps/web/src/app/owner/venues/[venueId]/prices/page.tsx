import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PricesPanel } from '@/components/owner/prices-panel';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Bảng giá' };

export default function PricesPage() {
  // The chosen court is read from the address
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-xl" />}>
      <PricesPanel />
    </Suspense>
  );
}
