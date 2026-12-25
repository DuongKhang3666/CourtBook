import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OwnerCalendar } from '@/components/owner/owner-calendar';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Lịch sân' };

export default function OwnerCalendarPage() {
  // The venue, day and opened booking are read from the address
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <OwnerCalendar />
    </Suspense>
  );
}
