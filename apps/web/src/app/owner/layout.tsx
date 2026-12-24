import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { robots: { index: false } };

// Guards every page under /owner. The API checks the role and the ownership on every request
export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  return <RequireAuth roles={['OWNER']}>{children}</RequireAuth>;
}
