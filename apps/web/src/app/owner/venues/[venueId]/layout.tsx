import { idSchema } from '@courtbook/shared';
import { notFound } from 'next/navigation';
import { VenueShell } from '@/components/owner/venue-shell';

export default async function VenueLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ venueId: string }>;
}) {
  const { venueId } = await params;
  // The id goes into the path of an API call
  if (!idSchema.safeParse(venueId).success) notFound();
  return <VenueShell id={venueId}>{children}</VenueShell>;
}
