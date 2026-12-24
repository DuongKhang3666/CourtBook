import type { CookieOptions, Request, Response } from 'express';
import { API_PREFIX } from '../../common/configure-app';
import type { SessionTokens } from './sessions.service';
import { ACCESS_TOKEN_SECONDS } from './tokens.service';

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

/**
 * httpOnly: page scripts cannot read the token, so injected code cannot steal it.
 * secure: sent over https only. Chrome, Edge and Firefox also accept it on http://localhost, so
 *   there is no development exception that could be left on by mistake.
 * sameSite: not sent with POST requests started by other sites.
 */
const SECURE_COOKIE = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
} as const satisfies CookieOptions;

const ACCESS_OPTIONS = { ...SECURE_COOKIE, path: '/' };
// The long-lived token goes only to the routes that need it: refresh and logout
const REFRESH_OPTIONS = { ...SECURE_COOKIE, path: `/${API_PREFIX}/auth` };

export function setAuthCookies(response: Response, tokens: SessionTokens) {
  response.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...ACCESS_OPTIONS,
    maxAge: ACCESS_TOKEN_SECONDS * 1000,
  });
  response.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...REFRESH_OPTIONS,
    expires: tokens.expiresAt,
  });
}

/** Browsers remove a cookie only when the path and flags are the same as when it was set. */
export function clearAuthCookies(response: Response) {
  response.clearCookie(ACCESS_COOKIE, ACCESS_OPTIONS);
  response.clearCookie(REFRESH_COOKIE, REFRESH_OPTIONS);
}

export function readCookie(request: Request, name: string): unknown {
  return (request.cookies as Record<string, unknown>)[name];
}
