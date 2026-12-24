import { QueryClient } from '@tanstack/react-query';
import { watchSession } from './session';

// Captures what `watchSession` subscribes to, so the test can fire it
const listeners: { expired?: () => void; disabled?: (cookiesRemoved: boolean) => void } = {};
jest.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  api: {
    onSessionExpired: (listener: () => void) => {
      listeners.expired = listener;
      return () => {};
    },
    onAccountDisabled: (listener: (cookiesRemoved: boolean) => void) => {
      listeners.disabled = listener;
      return () => {};
    },
  },
}));

function setup() {
  const queryClient = new QueryClient();
  watchSession(queryClient);
  queryClient.setQueryData(['auth', 'me'], { id: 'user-1' });
  queryClient.setQueryData(['bookings'], ['a booking of user 1']);
  return queryClient;
}

describe.each(['expired', 'disabled'] as const)('when the session is %s', (reason) => {
  it('turns the user into a guest and forgets their data', () => {
    const queryClient = setup();

    listeners[reason]!(true);

    expect(queryClient.getQueryData(['auth', 'me'])).toBeNull();
    expect(queryClient.getQueryData(['bookings'])).toBeUndefined();
  });

  it('leaves the data of a guest alone, so a second report cannot start a loop', () => {
    const queryClient = setup();
    listeners[reason]!(true);
    queryClient.setQueryData(['venues'], ['public']);

    listeners[reason]!(true);

    expect(queryClient.getQueryData(['venues'])).toEqual(['public']);
  });
});
