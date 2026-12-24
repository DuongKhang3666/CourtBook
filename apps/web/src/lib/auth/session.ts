'use client';

// Who is logged in, and the three actions that change it
import {
  authResponseSchema,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@courtbook/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { useHydrated } from '@/lib/use-hydrated';

/**
 * Queries whose key starts with 'auth' describe the session. Every other query is treated as
 * data of the current user and is thrown away when the user changes.
 */
const CURRENT_USER_KEY = ['auth', 'me'] as const;
const isUserData = {
  predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[0] !== 'auth',
};

// Tells the other tabs that someone logged in or out here. Browser only: Node also has
// BroadcastChannel, and an open channel would keep `next build` from exiting.
const channel =
  typeof window === 'undefined' || !window.BroadcastChannel
    ? null
    : new BroadcastChannel('courtbook-session');

async function fetchCurrentUser(signal: AbortSignal): Promise<User | null> {
  try {
    const { user } = await api.request('/auth/me', { schema: authResponseSchema, signal });
    return user;
  } catch (error) {
    // Not errors for the UI, both simply mean "guest". A locked account is told so separately.
    if (error instanceof ApiError && (error.status === 401 || error.code === 'ACCOUNT_DISABLED')) {
      return null;
    }
    throw error;
  }
}

/**
 * `data` is undefined while loading and null for a guest.
 *
 * The server renders without knowing who is visiting. Parts of a page hydrate one after another,
 * so the answer can already be in the cache when a later part hydrates. That first render must
 * still match the server HTML, so until then the hook says "not known yet".
 */
export function useCurrentUser() {
  const hydrated = useHydrated();
  const { data, isError, error, refetch } = useQuery({
    queryKey: CURRENT_USER_KEY,
    queryFn: ({ signal }) => fetchCurrentUser(signal),
    staleTime: 60_000,
  });
  return hydrated
    ? { data, isError, error, refetch }
    : { data: undefined, isError: false, error: null, refetch };
}

/** Keeps the cache in step with session changes from elsewhere. Returns an unsubscribe function. */
export function watchSession(queryClient: QueryClient) {
  // Turns a signed-in visitor into a guest and throws their data away. Does nothing for a guest,
  // so a refetch that fails again cannot start a loop.
  const clearUser = () => {
    // A guest has nothing to clear, and public data may be loading right now
    if (!queryClient.getQueryData(CURRENT_USER_KEY)) return;
    queryClient.setQueryData(CURRENT_USER_KEY, null);
    void queryClient.resetQueries(isUserData);
  };

  const unsubscribeExpired = api.onSessionExpired(clearUser);
  const unsubscribeDisabled = api.onAccountDisabled((cookiesRemoved) => {
    clearUser();
    // Other tabs still show the user. Told only when the cookies are gone: if they stayed, every
    // tab would be refused again and tell the others again, without end.
    if (cookiesRemoved) channel?.postMessage('changed');
  });

  // Another tab logged in or out: the cookies changed under us, so load everything again
  const onMessage = () => void queryClient.resetQueries();
  channel?.addEventListener('message', onMessage);

  return () => {
    unsubscribeExpired();
    unsubscribeDisabled();
    channel?.removeEventListener('message', onMessage);
  };
}

function useStartSession<Body extends LoginRequest | RegisterRequest>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Body) =>
      api.changeSession(() =>
        api.request(path, { method: 'POST', body, schema: authResponseSchema }),
      ),
    async onSuccess({ user }) {
      // Stop a session check that is still running, or its older answer would overwrite the user
      await queryClient.cancelQueries({ queryKey: CURRENT_USER_KEY });
      queryClient.removeQueries(isUserData);
      queryClient.setQueryData(CURRENT_USER_KEY, user);
      channel?.postMessage('changed');
    },
  });
}

export const useLogin = () => useStartSession<LoginRequest>('/auth/login');
export const useRegister = () => useStartSession<RegisterRequest>('/auth/register');

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.changeSession(() => api.request('/auth/logout', { method: 'POST' })),
    // Only on success: the cookies are httpOnly, so if the server did not remove them the user
    // is still logged in and the page must not pretend otherwise
    onSuccess() {
      channel?.postMessage('changed');
      queryClient.clear();
      // A full page load also drops everything held in component state
      window.location.replace('/');
    },
  });
}
