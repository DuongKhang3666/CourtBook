// The only way the web app talks to the API. Browser only: URLs are relative (same origin, through
// the Next.js rewrite) and the session lives in httpOnly cookies that the browser adds itself.
import type { z } from 'zod';
import { ApiError, errorFromResponse, networkError } from './error';

const API_BASE = '/api/v1';

// Generous because a sleeping free-tier server needs a while to wake up
const TIMEOUT_MS = 60_000;

// These create, rotate or end the session. Their errors are final answers: no refresh, no logout.
const SESSION_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

/** What the client needs from the browser. Tests replace these. */
export type ApiClientEnvironment = {
  fetch: typeof fetch;
  /** Runs one task at a time, across all tabs of the site. */
  lock: <T>(task: () => Promise<T>) => Promise<T>;
  /** When the session cookies last changed, shared between tabs. 0 if never. */
  sessionClock: { get: () => number; set: (time: number) => void };
  now: () => number;
};

export function createApiClient(env: ApiClientEnvironment) {
  const sessionExpiredListeners = new Set<() => void>();
  const accountDisabledListeners = new Set<(cookiesRemoved: boolean) => void>();
  let pendingRefresh: Promise<boolean> | null = null;
  let pendingDrop: Promise<void> | null = null;

  async function send(path: string, { method = 'GET', body, signal }: RequestOptions) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      return await env.fetch(API_BASE + path, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      // Cancelled by the caller: not a failure to show to the user
      if (signal?.aborted) throw error;
      throw networkError();
    }
  }

  function subscribe<Listener>(listeners: Set<Listener>, listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  /** True when login, logout or a refresh replaced the cookies after `time`, in any tab. */
  function cookiesChangedSince(time: number) {
    const changedAt = env.sessionClock.get();
    return changedAt > time && changedAt <= env.now();
  }

  /**
   * The account was locked while signed in. The API now refuses these cookies on every request,
   * so remove them and tell the app. Call only while holding the lock.
   */
  async function dropDisabledSession() {
    // If this fails the cookies stay, the next request is refused too and tries again
    const response = await send('/auth/logout', { method: 'POST' }).catch(() => null);
    const cookiesRemoved = response?.ok ?? false;
    if (cookiesRemoved) env.sessionClock.set(env.now());
    accountDisabledListeners.forEach((listener) => listener(cookiesRemoved));
  }

  /** Requests that are refused together share one logout. */
  function endDisabledSession(requestSentAt: number) {
    pendingDrop ??= env
      .lock(async () => {
        // Someone signed in again in the meantime: these are not the cookies that were refused
        if (!cookiesChangedSince(requestSentAt)) await dropDisabledSession();
      })
      .finally(() => {
        pendingDrop = null;
      });
    return pendingDrop;
  }

  /**
   * Gets new cookies after a 401. Returns false when the session is over.
   *
   * The API rotates the refresh token and treats a second use of the old one as theft, which ends
   * the whole session. So there must never be two refresh calls with the same cookie:
   * requests in this tab share one promise, and the lock makes other tabs wait their turn.
   */
  function refreshSession(requestSentAt: number) {
    pendingRefresh ??= env
      .lock(async () => {
        // The cookies changed after that request left (another tab, or an earlier refresh):
        // it only needs to be sent again
        if (cookiesChangedSince(requestSentAt)) return true;

        const response = await send('/auth/refresh', { method: 'POST' });
        if (response.ok) {
          env.sessionClock.set(env.now());
          return true;
        }
        // 401/403 means logged out. Anything else (429, 500) says nothing about the session.
        const error = await errorFromResponse(response);
        if (response.status !== 401 && response.status !== 403) throw error;

        if (error.code === 'ACCOUNT_DISABLED') await dropDisabledSession();
        else sessionExpiredListeners.forEach((listener) => listener());
        return false;
      })
      .finally(() => {
        pendingRefresh = null;
      });
    return pendingRefresh;
  }

  /**
   * Calls `/api/v1${path}` and checks the response against `schema` from `@courtbook/shared`.
   * Without a schema the response body is ignored (for example 204 from logout).
   * Throws `ApiError`.
   */
  function request<S extends z.ZodType>(
    path: string,
    options: RequestOptions & { schema: S },
  ): Promise<z.output<S>>;
  function request(path: string, options?: RequestOptions): Promise<void>;
  async function request(path: string, options: RequestOptions & { schema?: z.ZodType } = {}) {
    const usesSession = !SESSION_PATHS.includes(path);
    let sentAt = env.now();
    let response = await send(path, options);

    // Retried once. A rejected request changed nothing, so sending a POST again is safe.
    if (response.status === 401 && usesSession) {
      if (await refreshSession(sentAt)) {
        sentAt = env.now();
        response = await send(path, options);
      }
    }

    if (!response.ok) {
      const error = await errorFromResponse(response);
      if (error.code === 'ACCOUNT_DISABLED' && usesSession) await endDisabledSession(sentAt);
      throw error;
    }
    if (!options.schema) return;

    const parsed = options.schema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ApiError(
        'INVALID_RESPONSE',
        'Máy chủ trả về dữ liệu không đúng. Vui lòng thử lại.',
        response.status,
        { issues: parsed.error.issues },
      );
    }
    return parsed.data;
  }

  return {
    request,

    /**
     * Wraps login, register and logout. They replace the session cookies, so they must not run
     * while a refresh is in flight. `task` may only call the auth paths above: any other path
     * could try to refresh and would wait for this same lock forever.
     */
    changeSession<T>(task: () => Promise<T>) {
      return env.lock(async () => {
        const result = await task();
        env.sessionClock.set(env.now());
        return result;
      });
    },

    /** Called once when a refresh shows that the user is no longer logged in. */
    onSessionExpired(listener: () => void) {
      return subscribe(sessionExpiredListeners, listener);
    },

    /** Called when the account is locked, after the logout that should remove its cookies. */
    onAccountDisabled(listener: (cookiesRemoved: boolean) => void) {
      return subscribe(accountDisabledListeners, listener);
    },
  };
}
