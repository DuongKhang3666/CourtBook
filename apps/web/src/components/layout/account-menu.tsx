'use client';

import { Popover } from '@base-ui/react/popover';
import type { User } from '@courtbook/shared';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/lib/auth/session';
import { ROLE_LABELS } from './nav-items';

/** Name button in the header that opens the account details and the logout button. */
export function AccountMenu({ user }: { user: User }) {
  const logout = useLogout();
  // Stays locked after success too, while the browser loads the home page
  const loggingOut = logout.isPending || logout.isSuccess;

  return (
    <Popover.Root>
      <Popover.Trigger
        render={<Button variant="outline" className="max-w-full min-w-0 max-sm:px-2" />}
      >
        <UserRound aria-hidden="true" strokeWidth={1.75} />
        <span className="sr-only">Tài khoản: </span>
        {/* No room for a name on the narrowest phones; it stays the label of the button */}
        <span className="max-w-24 truncate max-[26rem]:sr-only min-[26rem]:max-w-32 sm:max-w-64">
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
