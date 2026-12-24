import type { Metadata } from 'next';
import { OwnerVenueList } from '@/components/owner/venue-list';

export const metadata: Metadata = { title: 'Cơ sở của tôi' };

export default function OwnerVenuesPage() {
  return <OwnerVenueList />;
}
