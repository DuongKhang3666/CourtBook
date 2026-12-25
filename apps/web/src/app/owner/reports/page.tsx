import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReportDashboard } from '@/components/owner/report-dashboard';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Báo cáo' };

export default function ReportsPage() {
  // The filter is read from the address
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ReportDashboard />
    </Suspense>
  );
}
