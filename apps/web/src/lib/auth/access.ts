import type { User, UserRole } from '@courtbook/shared';

export type Access = 'loading' | 'error' | 'guest' | 'forbidden' | 'allowed';

/**
 * What a protected page should show. `user` is undefined while unknown and null for a guest.
 * Any signed-in user is allowed when `roles` is not given.
 */
export function getAccess(
  { user, isError }: { user: User | null | undefined; isError: boolean },
  roles?: readonly UserRole[],
): Access {
  if (user === undefined) return isError ? 'error' : 'loading';
  if (user === null) return 'guest';
  return !roles || roles.includes(user.role) ? 'allowed' : 'forbidden';
}
