// Usage:
//   const { user } = await api.request('/auth/me', { schema: authResponseSchema });
//   await api.request('/bookings/1/cancel', { method: 'POST' });
import { createApiClient } from './client';

export { ApiError, isTemporaryError } from './error';

const CLOCK_KEY = 'courtbook:session-changed-at';
let changedAt = 0;

export const api = createApiClient({
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  // Web Locks are missing on plain http other than localhost. One tab is still protected there.
  lock: (task) =>
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('courtbook-session', task)
      : task(),
  // localStorage can throw (storage blocked), so the value is also kept in memory
  sessionClock: {
    get() {
      try {
        return Math.max(changedAt, Number(localStorage.getItem(CLOCK_KEY)) || 0);
      } catch {
        return changedAt;
      }
    },
    set(time) {
      changedAt = time;
      try {
        localStorage.setItem(CLOCK_KEY, String(time));
      } catch {
        // Other tabs will refresh once more than needed, which is harmless
      }
    },
  },
});
