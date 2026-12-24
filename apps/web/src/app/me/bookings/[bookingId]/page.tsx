import { idSchema } from '@courtbook/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BookingView } from '@/components/booking/booking-view';

export const metadata: Metadata = { title: 'Chi tiết đơn', robots: { index: false } };

export default async function BookingPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  if (!idSchema.safeParse(bookingId).success) notFound();
  return <BookingView id={bookingId} page="detail" />;
}
