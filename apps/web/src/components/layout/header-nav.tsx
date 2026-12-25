'use client';

import { cn } from 'cn';
import { RotateCw } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { authHref } from '@/lib/auth/return-path';
import { useCurrentUser } from '@/lib/auth/session';
import { AccountMenu } from './account-menu';
import { navItemsFor } from './nav-items';

// Written out in full, so that Tailwind finds the classes
const LAYOUTS = {
  few: {
    link: 'max-sm:size-11 max-sm:px-0',
    icon: 'sm:hidden',
    label: 'max-sm:sr-only',
    name: 'max-[26rem]:sr-only',
  },
  many: {
    link: 'max-md:size-11 max-md:px-0',
    icon: 'md:hidden',
    label: 'max-md:sr-only',
    name: 'max-md:sr-only',
  },
};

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

  const items = navItemsFor(user?.role ?? null);
  // Owners and the admin have more entries: they keep to icons up to a wider screen
  const layout = items.length > 2 ? LAYOUTS.many : LAYOUTS.few;
  const links = items.map(({ href, label, icon: Icon }) => (
    <Link
      key={href}
      href={href}
      aria-current={
        pathname === href ? 'page' : pathname.startsWith(`${href}/`) ? 'true' : undefined
      }
      className={buttonVariants({
        variant: 'ghost',
        className: cn(
          'shrink-0 aria-[current]:underline aria-[current]:underline-offset-8',
          Icon && layout.link,
          // Four icons do not fit a phone of 360px. The name of the site leads to the search too
          items.length > 3 && href === '/venues' && 'max-sm:hidden',
        ),
      })}
    >
      {Icon && <Icon aria-hidden="true" className={layout.icon} strokeWidth={1.75} />}
      {/* The label stays for screen readers when only the icon is shown */}
      <span className={Icon ? layout.label : undefined}>{label}</span>
    </Link>
  ));

  if (user) {
    return (
      <>
        {links}
        <AccountMenu user={user} nameClassName={layout.name} />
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
        className={buttonVariants({ variant: 'ghost', className: 'px-2 max-sm:text-sm sm:px-4' })}
      >
        Đăng nhập
      </Link>
      <Link
        href={authHref('/register', returnTo)}
        aria-current={pathname === '/register' ? 'page' : undefined}
        className={buttonVariants({ className: 'px-2 max-sm:text-sm sm:px-4' })}
      >
        Đăng ký
      </Link>
    </>
  );
}
