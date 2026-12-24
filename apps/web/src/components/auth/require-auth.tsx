'use client';

import type { UserRole } from '@courtbook/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ErrorState } from '@/components/error-state';
import { PageMessage } from '@/components/page-message';
import { WakingNotice } from '@/components/waking-notice';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getAccess } from '@/lib/auth/access';
import { authHref } from '@/lib/auth/return-path';
import { useCurrentUser } from '@/lib/auth/session';

/**
 * Wraps a page or a section layout that needs a signed-in user:
 *
 *   <RequireAuth roles={['OWNER']}>{children}</RequireAuth>
 *
 * This is user experience only and protects nothing: anyone can change code in their own browser.
 * The API checks the session, the role and the ownership on every request.
 *
 * It runs in the browser because the server of the web app cannot tell reliably who is there: the
 * access cookie disappears after 15 minutes and only the browser can use the refresh cookie.
 */
export function RequireAuth({
  roles,
  children,
}: {
  roles?: readonly UserRole[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { data: user, isError, error, refetch } = useCurrentUser();
  const access = getAccess({ user, isError }, roles);

  useEffect(() => {
    if (access !== 'guest') return;
    const here = window.location.pathname + window.location.search;
    router.replace(authHref('/login', here));
  }, [access, router]);

  switch (access) {
    case 'allowed':
      return children;
    case 'error':
      return <ErrorState message={error?.message ?? ''} onRetry={() => void refetch()} />;
    case 'forbidden':
      return (
        <PageMessage
          title="Bạn không có quyền xem trang này"
          actions={
            <Link href="/" className={buttonVariants()}>
              Về trang chủ
            </Link>
          }
        >
          Trang này dành cho loại tài khoản khác.
        </PageMessage>
      );
    default:
      return (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">
            {access === 'guest' ? 'Đang chuyển đến trang đăng nhập' : 'Đang kiểm tra đăng nhập'}
          </span>
          <WakingNotice />
          <Skeleton className="h-10 w-2/3 max-w-sm" />
          <Skeleton className="h-40" />
        </div>
      );
  }
}
