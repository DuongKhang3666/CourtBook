import type { Metadata } from 'next';
import { NewVenue } from '@/components/owner/new-venue';

export const metadata: Metadata = { title: 'Thêm cơ sở' };

export default function NewVenuePage() {
  return <NewVenue />;
}
