import { authResponseSchema } from '@courtbook/shared';
import { createApiClient, type ApiClientEnvironment } from './client';
import { ApiError } from './error';

const USER = {
  id: '3f2b8f0e-6c4a-4c1e-9d55-0a4f1f1f2b10',
  email: 'khach@example.com',
  fullName: 'Nguyễn Văn A',
  phone: '0900000000',
  role: 'CUSTOMER',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const apiError = (status: number, code: string) =>
  json(status, { code, message: `message of ${code}`, details: {}, requestId: 'req-1' });

/**
 * A fake API with one session. The access token starts expired, like after 15 minutes.
 * `clientSide` is what all tabs of one browser share: the lock and the session clock.
 */
function setup() {
  const server = {
    accessValid: false,
    refreshStatus: 200,
    refreshCalls: 0,
    requests: [] as string[],
  };

  const fakeFetch: typeof fetch = async (input) => {
    const path = String(input).replace('/api/v1', '');
    server.requests.push(path);
    if (path === '/auth/refresh') {
      server.refreshCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (server.refreshStatus !== 200) return apiError(server.refreshStatus, 'UNAUTHORIZED');
      server.accessValid = true;
      return json(200, { user: USER });
    }
    if (path === '/auth/login') return apiError(401, 'INVALID_CREDENTIALS');
    return server.accessValid ? json(200, { user: USER }) : apiError(401, 'UNAUTHORIZED');
  };

  let time = 0;
  let changedAt = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const clientSide: ApiClientEnvironment = {
    fetch: fakeFetch,
    now: () => ++time,
    lock: <T>(task: () => Promise<T>) => {
      const result = queue.then(task);
      queue = result.catch(() => undefined);
      return result;
    },
    sessionClock: { get: () => changedAt, set: (value) => (changedAt = value) },
  };

  return { server, clientSide, client: createApiClient(clientSide) };
}

const me = (client: ReturnType<typeof createApiClient>) =>
  client.request('/auth/me', { schema: authResponseSchema });

describe('refresh after 401', () => {
  it('refreshes once for requests that fail together, then retries all of them', async () => {
    const { server, client } = setup();

    const results = await Promise.all([me(client), me(client), me(client)]);

    expect(results.map((result) => result.user.email)).toEqual(Array(3).fill(USER.email));
    expect(server.refreshCalls).toBe(1);
  });

  it('does not refresh again for a 401 that arrives after the refresh finished', async () => {
    const { server, clientSide } = setup();
    let releaseSlow = () => {};
    let slowSent = false;
    const client = createApiClient({
      ...clientSide,
      fetch: async (input, init) => {
        if (String(input).endsWith('/slow') && !slowSent) {
          slowSent = true;
          await new Promise<void>((resolve) => (releaseSlow = resolve));
          return apiError(401, 'UNAUTHORIZED'); // answer to the old cookie
        }
        return clientSide.fetch(input, init);
      },
    });

    const slow = client.request('/slow');
    await me(client);
    releaseSlow();
    await slow;

    expect(server.refreshCalls).toBe(1);
  });

  it('refreshes once when two tabs fail at the same time', async () => {
    const { server, clientSide } = setup();
    const firstTab = createApiClient(clientSide);
    const secondTab = createApiClient(clientSide);

    await Promise.all([me(firstTab), me(secondTab)]);

    expect(server.refreshCalls).toBe(1);
  });

  it('refreshes again when the new access token expires later', async () => {
    const { server, client } = setup();

    await me(client);
    server.accessValid = false;
    await me(client);

    expect(server.refreshCalls).toBe(2);
  });

  it('reports an ended session once and fails every request with 401', async () => {
    const { server, client } = setup();
    server.refreshStatus = 401;
    const listener = jest.fn();
    client.onSessionExpired(listener);

    const results = await Promise.allSettled([me(client), me(client)]);

    expect(results).toMatchObject([
      { status: 'rejected', reason: { status: 401, code: 'UNAUTHORIZED' } },
      { status: 'rejected', reason: { status: 401, code: 'UNAUTHORIZED' } },
    ]);
    expect(server.refreshCalls).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when the refresh fails for another reason', async () => {
    const { server, client } = setup();
    server.refreshStatus = 500;
    const listener = jest.fn();
    client.onSessionExpired(listener);

    await expect(me(client)).rejects.toMatchObject({ status: 500 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('retries only once, so a server that keeps answering 401 causes no loop', async () => {
    const paths: string[] = [];
    const client = createApiClient({
      ...setup().clientSide,
      fetch: async (input) => {
        paths.push(String(input).replace('/api/v1', ''));
        return String(input).endsWith('/auth/refresh')
          ? json(200, { user: USER })
          : apiError(401, 'UNAUTHORIZED');
      },
    });

    await expect(me(client)).rejects.toMatchObject({ status: 401 });
    expect(paths).toEqual(['/auth/me', '/auth/refresh', '/auth/me']);
  });

  it('does not refresh when the login itself answers 401', async () => {
    const { server, client } = setup();

    await expect(
      client.changeSession(() => client.request('/auth/login', { method: 'POST', body: {} })),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(server.requests).toEqual(['/auth/login']);
  });
});

describe('account locked while signed in', () => {
  /** A fake API that refuses the locked account. `server` records what was asked. */
  function setupLocked({ accessExpired = false, logoutStatus = 204 } = {}) {
    const server = { requests: [] as string[] };
    const { clientSide } = setup();
    const client = createApiClient({
      ...clientSide,
      fetch: async (input) => {
        const path = String(input).replace('/api/v1', '');
        server.requests.push(path);
        if (path === '/auth/logout') {
          return logoutStatus === 204
            ? new Response(null, { status: 204 })
            : apiError(logoutStatus, 'INTERNAL_ERROR');
        }
        // An expired access token is noticed first, the lock only by the refresh
        if (accessExpired && path !== '/auth/refresh') return apiError(401, 'UNAUTHORIZED');
        return apiError(403, 'ACCOUNT_DISABLED');
      },
    });
    const onDisabled = jest.fn();
    const onExpired = jest.fn();
    client.onAccountDisabled(onDisabled);
    client.onSessionExpired(onExpired);
    return { server, client, clientSide, onDisabled, onExpired };
  }

  const logouts = (requests: string[]) => requests.filter((path) => path === '/auth/logout');

  it('removes the cookies once and tells the app, without retrying', async () => {
    const { server, client, onDisabled } = setupLocked();

    const results = await Promise.allSettled([me(client), client.request('/me/bookings')]);

    expect(results).toMatchObject([
      { status: 'rejected', reason: { status: 403, code: 'ACCOUNT_DISABLED' } },
      { status: 'rejected', reason: { status: 403, code: 'ACCOUNT_DISABLED' } },
    ]);
    expect(server.requests).toEqual(['/auth/me', '/me/bookings', '/auth/logout']);
    expect(onDisabled.mock.calls).toEqual([[true]]);
  });

  it('does the same when the refresh is what reports the lock', async () => {
    const { server, client, onDisabled, onExpired } = setupLocked({ accessExpired: true });

    await expect(me(client)).rejects.toMatchObject({ status: 401 });

    expect(server.requests).toEqual(['/auth/me', '/auth/refresh', '/auth/logout']);
    expect(onDisabled).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('still tells the app, and does not loop, when the logout fails', async () => {
    const { server, client, onDisabled } = setupLocked({ logoutStatus: 500 });

    await expect(me(client)).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });

    expect(logouts(server.requests)).toHaveLength(1);
    expect(onDisabled.mock.calls).toEqual([[false]]);
  });

  it('keeps the cookies of a login that happened while the request was on its way', async () => {
    const { server, client, clientSide, onDisabled } = setupLocked();

    const request = me(client);
    clientSide.sessionClock.set(clientSide.now()); // signed in again, for example in another tab
    await expect(request).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });

    expect(logouts(server.requests)).toHaveLength(0);
    expect(onDisabled).not.toHaveBeenCalled();
  });

  it('leaves a refused login to the login form', async () => {
    const { server, client, onDisabled } = setupLocked();

    await expect(
      client.changeSession(() => client.request('/auth/login', { method: 'POST', body: {} })),
    ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });

    expect(server.requests).toEqual(['/auth/login']);
    expect(onDisabled).not.toHaveBeenCalled();
  });
});

describe('responses', () => {
  const clientAnswering = (respond: () => Promise<Response>) =>
    createApiClient({ ...setup().clientSide, fetch: respond });

  it('keeps every field of an API error', async () => {
    const client = clientAnswering(async () =>
      json(409, { code: 'EMAIL_TAKEN', message: 'taken', details: { a: 1 }, requestId: 'req-9' }),
    );

    const error = await client.request('/auth/register', { method: 'POST' }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'EMAIL_TAKEN',
      message: 'taken',
      status: 409,
      details: { a: 1 },
      requestId: 'req-9',
    });
  });

  it('reports a lost connection as NETWORK_ERROR', async () => {
    const client = clientAnswering(() => Promise.reject(new TypeError('Failed to fetch')));

    await expect(client.request('/venues')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });
  });

  it('copes with an error page that is not JSON', async () => {
    const client = clientAnswering(
      async () => new Response('Internal Server Error', { status: 500 }),
    );

    await expect(client.request('/venues')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('rejects a successful response that does not match the schema', async () => {
    const client = clientAnswering(async () => json(200, { user: { email: 'x' } }));

    await expect(me(client)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('accepts 204 when no schema is given', async () => {
    const client = clientAnswering(async () => new Response(null, { status: 204 }));

    await expect(client.request('/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });
});
