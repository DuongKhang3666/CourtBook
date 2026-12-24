import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { getSafeReturnPath } from '@/lib/auth/return-path';
import { useCurrentUser } from '@/lib/auth/session';

/**
 * For the login and sign-up pages. Leaves as soon as there is a user, whether the form just
 * succeeded or the visitor was already logged in.
 */
export function useRedirectWhenSignedIn() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const { data: user } = useCurrentUser();

  useEffect(() => {
    if (user) router.replace(getSafeReturnPath(next));
  }, [user, next, router]);

  return { isSignedIn: Boolean(user), next };
}
