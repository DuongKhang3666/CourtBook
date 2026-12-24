// "Where to go after logging in" comes from the URL (`?next=`), so anyone can put anything in it.
// Following it blindly would let a link to our login page send people to a fake site (open
// redirect). Only paths inside this site are accepted.

/** Never a real host: it only lets `new URL` show where a value would lead. */
const BASE = 'http://internal.invalid';
const AUTH_PAGES = ['/login', '/register'];

export function getSafeReturnPath(value: string | null | undefined, fallback = '/'): string {
  // "//evil.com" is a full URL without the protocol
  if (!value || !value.startsWith('/') || value.startsWith('//')) return fallback;
  // Browsers read "\" as "/" and drop tabs and newlines, so "/\evil.com" or "/<tab>/evil.com"
  // would leave the site. \p{Cc} is every control character.
  if (/[\\\p{Cc}]/u.test(value)) return fallback;

  const url = new URL(value, BASE);
  // Dot segments can produce a new "//": "/..//evil.com" has the path "//evil.com".
  // Encoded slashes are refused too, no page of this app needs them.
  if (url.origin !== BASE || url.pathname.startsWith('//') || /%2f|%5c/i.test(url.pathname)) {
    return fallback;
  }
  // Returning to the login or sign-up page would be a loop
  if (AUTH_PAGES.includes(url.pathname.replace(/\/$/, ''))) return fallback;

  // The original text, so the query (chosen court, date, time) stays exactly as it was
  return value;
}

/** Link to the login or sign-up page that remembers where to come back to. */
export function authHref(page: '/login' | '/register', returnTo: string | null | undefined) {
  const path = getSafeReturnPath(returnTo);
  return path === '/' ? page : `${page}?next=${encodeURIComponent(path)}`;
}
