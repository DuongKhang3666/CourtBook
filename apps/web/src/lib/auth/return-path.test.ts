import { authHref, getSafeReturnPath } from './return-path';

/** What the login page does: the value is read back from its own URL. */
const fromUrl = (search: string) => getSafeReturnPath(new URLSearchParams(search).get('next'));

describe('getSafeReturnPath', () => {
  it.each([
    '/',
    '/venues',
    '/venues/san-cau-long-a?date=2026-12-24&court=2&from=1080&to=1170',
    '/venues?q=c%E1%BA%A7u+l%C3%B4ng&district=Qu%E1%BA%ADn+1',
    '/venues?back=%2F%2Fevil.com',
    '/me/bookings#upcoming',
  ])('keeps the internal path %s unchanged', (path) => {
    expect(getSafeReturnPath(path)).toBe(path);
  });

  it.each([
    ['nothing', null],
    ['an empty value', ''],
    ['an absolute URL', 'https://evil.com'],
    ['a protocol-relative URL', '//evil.com'],
    ['three slashes', '///evil.com'],
    ['a backslash', '/\\evil.com'],
    ['two backslashes', '\\\\evil.com'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a relative path', 'venues'],
    ['a leading space', ' //evil.com'],
    ['a tab between slashes', '/\t/evil.com'],
    ['a newline between slashes', '/\n/evil.com'],
    ['dot segments', '/..//evil.com'],
    ['encoded dot segments', '/%2e%2e//evil.com'],
    ['encoded slashes in the path', '/%2F%2Fevil.com'],
    ['an encoded backslash in the path', '/%5Cevil.com'],
    ['the login page', '/login?next=%2Fvenues'],
    ['the sign-up page', '/register/'],
  ])('rejects %s', (_, value) => {
    expect(getSafeReturnPath(value)).toBe('/');
  });

  it.each([
    'next=%2F%2Fevil.com',
    'next=%2F%5Cevil.com',
    'next=%252F%252Fevil.com',
    'next=%2F%09%2Fevil.com',
    'next=https%3A%2F%2Fevil.com',
  ])('rejects the encoded query %s', (search) => {
    expect(fromUrl(search)).toBe('/');
  });
});

describe('authHref', () => {
  it('round-trips a path with its query', () => {
    const path = '/venues/a?date=2026-12-24&court=2&from=1080';
    const href = authHref('/login', path);

    expect(fromUrl(href.slice(href.indexOf('?') + 1))).toBe(path);
  });

  it('adds no parameter for the home page or an unsafe value', () => {
    expect(authHref('/login', '/')).toBe('/login');
    expect(authHref('/register', '//evil.com')).toBe('/register');
  });
});
