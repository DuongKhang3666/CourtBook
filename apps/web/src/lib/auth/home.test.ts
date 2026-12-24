import { afterLoginPath } from './home';

it.each([
  [null, 'CUSTOMER', '/'],
  [null, 'OWNER', '/owner/venues'],
  [null, 'ADMIN', '/admin/venues'],
  ['/', 'OWNER', '/owner/venues'],
  ['/venues/may-tre?date=2026-12-26', 'CUSTOMER', '/venues/may-tre?date=2026-12-26'],
  ['/venues/may-tre', 'OWNER', '/venues/may-tre'],
  ['/me/bookings', 'CUSTOMER', '/me/bookings'],
  ['/me/bookings', 'OWNER', '/owner/venues'],
  ['/checkout/1', 'ADMIN', '/admin/venues'],
  ['/owner/venues/1?court=2', 'OWNER', '/owner/venues/1?court=2'],
  ['/owner', 'CUSTOMER', '/'],
  ['/admin/venues', 'OWNER', '/owner/venues'],
  ['/ownership', 'CUSTOMER', '/ownership'],
  ['//evil.com', 'OWNER', '/owner/venues'],
] as const)('after login with next=%s a %s goes to %s', (next, role, expected) => {
  expect(afterLoginPath(next, role)).toBe(expected);
});
