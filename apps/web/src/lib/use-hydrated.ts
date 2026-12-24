import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * False on the server and while React is hydrating the calling component, true otherwise.
 *
 * React uses the third argument (the server snapshot) during hydration and then renders once more
 * with the second. A component that mounts later, after a navigation, gets true at once.
 */
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
