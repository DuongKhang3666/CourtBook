import { parseBookingSelection, venueHref, pickedFromReturnPath } from './params';

const TODAY = '2026-12-24';
const COURT = '3f2b8f0e-6c4a-4c1e-9d55-0a4f1f1f2b10';
const FULL = { date: '2026-12-31', courtId: COURT, startMinute: 1080, endMinute: 1170 };
const VENUE = {
  openMinute: 360,
  closeMinute: 1320,
  courts: [{ id: COURT, name: 'Sân 1', sport: 'BADMINTON' as const }],
};
/** Open until midnight */
const LATE_VENUE = { ...VENUE, openMinute: 0, closeMinute: 1440 };

/** What the venue page receives for a link. */
const paramsOf = (href: string) =>
  Object.fromEntries(new URL(href, 'http://web.invalid').searchParams);
const parse = (params: Record<string, string>, venue = VENUE) =>
  parseBookingSelection(params, TODAY, venue);

describe('venueHref', () => {
  it('writes readable parameters and reads them back', () => {
    const href = venueHref('san-a', FULL);

    expect(href).toBe(`/venues/san-a?date=2026-12-31&court=${COURT}&start=18:00&end=19:30`);
    expect(parse(paramsOf(href))).toEqual({ selection: FULL });
  });

  it('writes midnight as the start or the end of the day', () => {
    expect(venueHref('a', { courtId: COURT, startMinute: 0 })).toContain('start=00:00');
    const late = { ...FULL, startMinute: 1320, endMinute: 1440 };
    expect(parse(paramsOf(venueHref('a', late)), LATE_VENUE)).toEqual({ selection: late });
  });

  it('adds no question mark without a selection, and never leaves the venue path', () => {
    expect(venueHref('san-a')).toBe('/venues/san-a');
    expect(venueHref('a/b?c')).toBe('/venues/a%2Fb%3Fc');
  });
});

describe('parseBookingSelection', () => {
  it('uses today, without saying anything, when there is no date', () => {
    for (const params of [{}, { date: '' }] as Record<string, string>[]) {
      expect(parse(params)).toEqual({ selection: { date: TODAY } });
    }
  });

  it('accepts today up to the 14th day after it', () => {
    for (const date of [TODAY, '2027-01-07']) {
      expect(parse({ date })).toEqual({ selection: { date } });
    }
  });

  it.each(['2026-12-23', '2027-01-08', '2026-02-30', 'tomorrow'])(
    'drops the times of the date %s, keeps the court and says so',
    (date) => {
      expect(parse({ date, court: COURT, start: '18:00', end: '19:00' })).toEqual({
        selection: { date: TODAY, courtId: COURT },
        problem: 'DATE',
      });
    },
  );

  it.each([
    ['05:30', '06:30'],
    ['21:30', '22:30'],
    ['22:00', undefined],
    ['23:00', '24:00'],
    ['05:00', undefined],
  ])('drops %s to %s, outside the opening hours 06:00 to 22:00, and says so', (start, end) => {
    expect(parse({ court: COURT, start, ...(end && { end }) })).toEqual({
      selection: { date: TODAY, courtId: COURT },
      problem: 'HOURS',
    });
  });

  it('keeps times that touch the opening and closing time', () => {
    for (const [start, end] of [
      ['06:00', '07:00'],
      ['21:00', '22:00'],
    ]) {
      expect(parse({ court: COURT, start: start!, end: end! }).problem).toBeUndefined();
    }
    expect(parse({ court: COURT, start: '21:30' }).selection.startMinute).toBe(1290);
  });

  it('needs a court of this venue for a start time, and a start time for an end time', () => {
    const other = '7d1c2a30-1111-4222-8333-944455556666';
    expect(parse({ start: '18:00', end: '19:00' })).toEqual({ selection: { date: TODAY } });
    expect(parse({ court: 'sân 1', start: '18:00' })).toEqual({ selection: { date: TODAY } });
    expect(parse({ court: other, start: '18:00' })).toEqual({ selection: { date: TODAY } });
    expect(parse({ court: COURT, end: '19:00' })).toEqual({
      selection: { date: TODAY, courtId: COURT },
    });
  });

  it.each(['18:15', '25:00', '6:00', '1800'])('ignores the start time %s', (start) => {
    expect(parse({ court: COURT, start })).toEqual({ selection: { date: TODAY, courtId: COURT } });
  });

  it.each(['18:30', '22:30', '17:00', '24:30'])(
    'ignores the end time %s for a booking from 18:00 (1 to 4 hours)',
    (end) => {
      expect(parse({ court: COURT, start: '18:00', end }).selection).toEqual({
        date: TODAY,
        courtId: COURT,
        startMinute: 1080,
      });
    },
  );

  it('takes the first value of a repeated parameter', () => {
    const params = { date: ['2026-12-25', '2026-12-26'] };
    expect(parseBookingSelection(params, TODAY, VENUE).selection).toEqual({ date: '2026-12-25' });
  });
});

it.each([
  ['/venues/san-a?date=2026-12-28&court=c&start=18:00&end=19:30', '2026-12-28', 1080, 1170],
])('reads the chosen time from the way back: %s', (path, date, startMinute, endMinute) => {
  expect(pickedFromReturnPath(path)).toEqual({ date, startMinute, endMinute });
});

it.each([
  null,
  '/me/bookings',
  '/venues/san-a',
  '/venues/san-a?date=2026-12-28',
  '/venues/san-a?date=soon&start=18:00&end=19:00',
  '/venues/san-a?date=2026-12-28&start=19:00&end=18:00',
])('names no time when the way back has none: %s', (path) => {
  expect(pickedFromReturnPath(path)).toBeNull();
});
