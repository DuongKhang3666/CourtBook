import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminVenues } from '@/components/admin/admin-venues';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Duyệt cơ sở' };

export default function AdminVenuesPage() {
  // The filter, page and opened venue are read from the address
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AdminVenues />
    </Suspense>
  );
}
