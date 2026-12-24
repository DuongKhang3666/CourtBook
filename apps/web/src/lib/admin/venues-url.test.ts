import { adminVenuesHref, parseAdminVenues } from './venues-url';

it('writes short addresses and reads them back', () => {
  expect(adminVenuesHref('pending')).toBe('/admin/venues');
  expect(adminVenuesHref('all', 2, 'abc')).toBe('/admin/venues?status=all&page=2&venue=abc');
  expect(parseAdminVenues(new URLSearchParams('status=all&page=2&venue=abc'))).toEqual({
    tab: 'all',
    page: 2,
    venueId: 'abc',
  });
});

it.each(['', 'status=x&page=0', 'status=ACTIVE&page=1.5', 'page=1e30'])(
  'falls back to the waiting venues and the first page for "%s"',
  (query) => {
    expect(parseAdminVenues(new URLSearchParams(query))).toEqual({
      tab: 'pending',
      page: 1,
      venueId: null,
    });
  },
);
