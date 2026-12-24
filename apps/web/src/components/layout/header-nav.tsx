'use client';

import { RotateCw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { authHref } from '@/lib/auth/return-path';
import { useCurrentUser } from '@/lib/auth/session';
import { AccountMenu } from './account-menu';
import { navItemsFor } from './nav-items';

/** The right side of the header. Depends on who is logged in. */
export function HeaderNav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: user, isError, refetch } = useCurrentUser();

  if (user === undefined) {
    // Unknown is not the same as guest: showing "log in" here would be misleading
    if (isError) {
      return (
        <Button variant="ghost" onClick={() => void refetch()}>
          <RotateCw aria-hidden="true" strokeWidth={1.75} />
          Tải lại tài khoản
        </Button>
      );
    }
    return <Skeleton className="h-11 w-40" />;
  }

  const links = navItemsFor(user?.role ?? null).map((item) => (
    <Link
      key={item.href}
      href={item.href}
      aria-current={pathname === item.href ? 'page' : undefined}
      className={buttonVariants({ variant: 'ghost' })}
    >
      {item.label}
    </Link>
  ));

  if (user) {
    return (
      <>
        {links}
        <AccountMenu user={user} />
      </>
    );
  }

  // Come back here after logging in. The login and sign-up pages pass their own `next` along.
  const query = searchParams.toString();
  const returnTo =
    pathname === '/login' || pathname === '/register'
      ? searchParams.get('next')
      : pathname + (query && `?${query}`);

  return (
    <>
      {links}
      <Link
        href={authHref('/login', returnTo)}
        aria-current={pathname === '/login' ? 'page' : undefined}
        className={buttonVariants({ variant: 'ghost', className: 'px-2 sm:px-4' })}
      >
        Đăng nhập
      </Link>
      <Link
        href={authHref('/register', returnTo)}
        aria-current={pathname === '/register' ? 'page' : undefined}
        className={buttonVariants({ className: 'px-3 sm:px-4' })}
      >
        Đăng ký
      </Link>
    </>
  );
}
