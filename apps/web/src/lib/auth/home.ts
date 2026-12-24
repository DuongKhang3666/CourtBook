// Where each role starts, and where to go after logging in
import type { UserRole } from '@courtbook/shared';
import { getSafeReturnPath } from './return-path';

const HOME: Record<UserRole, string> = {
  CUSTOMER: '/',
  OWNER: '/owner/venues',
  ADMIN: '/admin/venues',
};

/** Parts of the app that only one role can open. The API enforces it, this only avoids dead ends. */
const AREAS: [prefix: string, role: UserRole][] = [
  ['/owner', 'OWNER'],
  ['/admin', 'ADMIN'],
  ['/me', 'CUSTOMER'],
  ['/checkout', 'CUSTOMER'],
  ['/payment', 'CUSTOMER'],
];

/**
 * The page the visitor came from (`?next=`), unless this account cannot open it: a customer who
 * logs out and an owner who logs in on the same page should not be met by "no permission".
 */
export function afterLoginPath(next: string | null | undefined, role: UserRole) {
  const path = getSafeReturnPath(next, HOME[role]);
  if (path === '/') return HOME[role];
  const { pathname } = new URL(path, 'http://internal.invalid');
  const area = AREAS.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return area && area[1] !== role ? HOME[role] : path;
}
