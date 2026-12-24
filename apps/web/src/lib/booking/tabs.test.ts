import { myBookingsHref, parseMyBookings } from './tabs';

it('writes short URLs and reads them back', () => {
  expect(myBookingsHref('UPCOMING')).toBe('/me/bookings');
  expect(myBookingsHref('CANCELLED', 3)).toBe('/me/bookings?tab=cancelled&page=3');
  expect(parseMyBookings({ tab: 'cancelled', page: '3' })).toEqual({ tab: 'CANCELLED', page: 3 });
});

it.each([{}, { tab: 'PLAYED', page: '0' }, { tab: 'x', page: '1.5' }, { page: '1e30' }])(
  'falls back to the first tab and page for %j',
  (params) => {
    expect(parseMyBookings(params)).toEqual({ tab: 'UPCOMING', page: 1 });
  },
);
