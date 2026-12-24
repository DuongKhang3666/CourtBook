import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { robots: { index: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <RequireAuth roles={['ADMIN']}>{children}</RequireAuth>;
}
