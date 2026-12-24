'use client';

import { BUSINESS_ERROR_MESSAGES } from '@courtbook/shared';
import { Lock, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useCurrentUser } from '@/lib/auth/session';

/**
 * Says why the visitor was suddenly signed out. It lives in the root layout, so it stays while
 * they move to the login page. A refused login shows the same text inside the form instead.
 */
export function LockedAccountNotice() {
  const [locked, setLocked] = useState(false);
  const { data: user } = useCurrentUser();

  useEffect(() => api.onAccountDisabled(() => setLocked(true)), []);

  // Signed in with another account: forget the message (state adjusted during render)
  if (locked && user) setLocked(false);
  if (!locked || user) return null;

  return (
    <div role="alert" className="border-b border-danger bg-line text-danger">
      <div className="mx-auto flex max-w-content items-start gap-3 px-4 py-2">
        <Lock aria-hidden="true" className="mt-3 size-5 shrink-0" strokeWidth={1.75} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4">
          <p className="py-2.5">{BUSINESS_ERROR_MESSAGES.ACCOUNT_DISABLED}</p>
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4"
          >
            Đăng nhập tài khoản khác
          </Link>
        </div>
        <Button variant="ghost" size="icon" onClick={() => setLocked(false)}>
          <X aria-hidden="true" strokeWidth={1.75} />
          <span className="sr-only">Đóng thông báo</span>
        </Button>
      </div>
    </div>
  );
}
