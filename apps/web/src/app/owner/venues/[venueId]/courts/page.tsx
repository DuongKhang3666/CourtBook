import type { Metadata } from 'next';
import { CourtsPanel } from '@/components/owner/courts-panel';

export const metadata: Metadata = { title: 'Sân' };

export default function CourtsPage() {
  return <CourtsPanel />;
}
