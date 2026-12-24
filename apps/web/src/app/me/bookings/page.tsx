import type { Metadata } from 'next';
import { MyBookings } from '@/components/booking/my-bookings';
import { parseMyBookings } from '@/lib/booking/tabs';
import type { SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Đơn của tôi', robots: { index: false } };

export default async function MyBookingsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <MyBookings {...parseMyBookings(await searchParams)} />;
}
