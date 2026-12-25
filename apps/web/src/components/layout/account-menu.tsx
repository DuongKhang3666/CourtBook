'use client';

import { Popover } from '@base-ui/react/popover';
import type { User } from '@courtbook/shared';
import { cn } from 'cn';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/lib/auth/session';
import { ROLE_LABELS } from './nav-items';

/** Name button in the header that opens the account details and the logout button. */
export function AccountMenu({ user, nameClassName }: { user: User; nameClassName: string }) {
  const logout = useLogout();
  // Stays locked after success too, while the browser loads the home page
  const loggingOut = logout.isPending || logout.isSuccess;

  return (
    <Popover.Root>
      <Popover.Trigger
        // Gives way first when the row is full: the name gets shorter
        render={<Button variant="outline" className="min-w-0 shrink max-sm:px-2" />}
      >
        <UserRound aria-hidden="true" strokeWidth={1.75} />
        <span className="sr-only">Tài khoản: </span>
        {/* No room for a name on narrow screens; it stays the label of the button */}
        <span className={cn('max-w-32 min-w-0 truncate lg:max-w-64', nameClassName)}>
          {user.fullName}
        </span>
        <ChevronDown aria-hidden="true" strokeWidth={1.75} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} collisionPadding={8}>
          <Popover.Popup className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-3 rounded-xl border bg-popover p-4 text-popover-foreground">
            <div className="min-w-0 wrap-anywhere">
              <Popover.Title className="font-medium">{user.fullName}</Popover.Title>
              <p className="type-caption text-muted-foreground">{user.email}</p>
              <p className="type-caption text-muted-foreground">{ROLE_LABELS[user.role]}</p>
            </div>
            {logout.isError && (
              <p role="alert" className="type-caption text-destructive">
                Chưa đăng xuất được. {logout.error.message}
              </p>
            )}
            <Button
              variant="outline"
              disabled={loggingOut}
              focusableWhenDisabled
              onClick={() => logout.mutate()}
            >
              <LogOut aria-hidden="true" strokeWidth={1.75} />
              {loggingOut ? 'Đang đăng xuất…' : 'Đăng xuất'}
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
