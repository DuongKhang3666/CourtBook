import { onlyCourtsOf, parseBookingSelection, venueHref } from './params';

const TODAY = '2026-12-24';
const COURT = '3f2b8f0e-6c4a-4c1e-9d55-0a4f1f1f2b10';
const FULL = { date: '2026-12-31', courtId: COURT, startMinute: 1080, endMinute: 1170 };

/** What the venue page receives for a link. */
const paramsOf = (href: string) =>
  Object.fromEntries(new URL(href, 'http://web.invalid').searchParams);
const parse = (params: Record<string, string>) => parseBookingSelection(params, TODAY);

describe('venueHref', () => {
  it('writes readable parameters and reads them back', () => {
    const href = venueHref('san-a', FULL);

    expect(href).toBe(`/venues/san-a?date=2026-12-31&court=${COURT}&start=18:00&end=19:30`);
    expect(parse(paramsOf(href))).toEqual(FULL);
  });

  it('writes midnight as the start or the end of the day', () => {
    expect(venueHref('a', { courtId: COURT, startMinute: 0 })).toContain('start=00:00');
    const late = { ...FULL, startMinute: 1320, endMinute: 1440 };
    expect(parse(paramsOf(venueHref('a', late)))).toEqual(late);
  });

  it('adds no question mark without a selection, and never leaves the venue path', () => {
    expect(venueHref('san-a')).toBe('/venues/san-a');
    expect(venueHref('a/b?c')).toBe('/venues/a%2Fb%3Fc');
  });
});

describe('parseBookingSelection', () => {
  it('uses today when the date is missing, past, too far or not a date', () => {
    for (const date of ['', '2026-12-23', '2027-01-07', '2026-02-30', 'tomorrow']) {
      expect(parse({ date })).toEqual({ date: TODAY });
    }
    expect(parse({ date: '2027-01-06' })).toEqual({ date: '2027-01-06' }); // the 14th day
  });

  it('needs a court for a start time, and a start time for an end time', () => {
    expect(parse({ start: '18:00', end: '19:00' })).toEqual({ date: TODAY });
    expect(parse({ court: 'sân 1', start: '18:00' })).toEqual({ date: TODAY });
    expect(parse({ court: COURT, end: '19:00' })).toEqual({ date: TODAY, courtId: COURT });
  });

  it.each(['18:15', '25:00', '24:00', '6:00', '1800'])('ignores the start time %s', (start) => {
    expect(parse({ court: COURT, start })).toEqual({ date: TODAY, courtId: COURT });
  });

  it.each(['18:30', '22:30', '17:00', '24:30'])(
    'ignores the end time %s for a booking from 18:00 (1 to 4 hours)',
    (end) => {
      expect(parse({ court: COURT, start: '18:00', end })).toEqual({
        date: TODAY,
        courtId: COURT,
        startMinute: 1080,
      });
    },
  );

  it('takes the first value of a repeated parameter', () => {
    expect(parseBookingSelection({ date: ['2026-12-25', '2026-12-26'] }, TODAY)).toEqual({
      date: '2026-12-25',
    });
  });
});

describe('onlyCourtsOf', () => {
  const court = { id: COURT, name: 'Sân 1', sport: 'BADMINTON' as const };

  it('keeps a court of this venue and drops any other with its times', () => {
    expect(onlyCourtsOf(FULL, [court])).toEqual(FULL);
    expect(onlyCourtsOf(FULL, [])).toEqual({ date: FULL.date });
  });
});
