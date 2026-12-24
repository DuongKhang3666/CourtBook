import { bookableDates } from './dates';

it('offers today and the 14 days after it, like the API', () => {
  const dates = bookableDates('2026-12-24');

  expect(dates).toHaveLength(15);
  expect(dates[0]).toBe('2026-12-24');
  expect(dates.at(-1)).toBe('2027-01-07'); // today + 14, into the next year
});
