import { idSchema } from '@courtbook/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BookingView } from '@/components/booking/booking-view';

export const metadata: Metadata = { title: 'Giữ chỗ', robots: { index: false } };

export default async function CheckoutPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  if (!idSchema.safeParse(bookingId).success) notFound();
  return <BookingView id={bookingId} page="checkout" />;
}
