import type { Metadata } from 'next';
import { VenueInfoTab } from '@/components/owner/venue-info-tab';

export const metadata: Metadata = { title: 'Thông tin cơ sở' };

export default function VenueInfoPage() {
  return <VenueInfoTab />;
}
