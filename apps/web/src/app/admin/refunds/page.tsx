import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminRefunds } from '@/components/admin/admin-refunds';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Hoàn tiền' };

export default function AdminRefundsPage() {
  // The filter and page are read from the address
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AdminRefunds />
    </Suspense>
  );
}
