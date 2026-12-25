import type { OwnerBooking } from '@courtbook/shared';
import {
  calendarHref,
  canCancel,
  canMarkNoShow,
  cellAt,
  parseCalendar,
  placeBooking,
  shownMinutes,
  weekOf,
} from './calendar';

const TODAY = '2026-12-25';
const parse = (query: string) => parseCalendar(new URLSearchParams(query), TODAY);
const at = (time: string, date = TODAY) => Date.parse(`${date}T${time}:00+07:00`);
const booking = (patch: Partial<OwnerBooking> = {}) =>
  ({
    courtId: 'c1',
    source: 'ONLINE',
    status: 'CONFIRMED',
    startAt: new Date(at('18:00')).toISOString(),
    endAt: new Date(at('19:00')).toISOString(),
    ...patch,
  }) as OwnerBooking;

it('keeps what is shown and opened in the address', () => {
  expect(parse('')).toEqual({
    venueId: null,
    date: TODAY,
    view: 'day',
    courtId: null,
    add: null,
    bookingId: null,
  });
  expect(calendarHref(parse(''), TODAY)).toBe('/owner/calendar');
  const query = 'venue=v&date=2026-12-27&view=week&court=c1&new=c1_2026-12-28_1080&booking=b';
  expect(calendarHref(parse(query), TODAY)).toBe(`/owner/calendar?${query}`);
});

it.each(['new=c1', 'new=c1_2026-13-01_60', 'new=c1_2026-12-28_61', 'new=c1_2026-12-28_1440'])(
  'ignores "%s"',
  (query) => expect(parse(query).add).toBeNull(),
);

it('finds the week from Monday to Sunday', () => {
  // A Friday and a Sunday of the same week
  expect(weekOf('2026-12-25')).toEqual(weekOf('2026-12-27'));
  expect(weekOf('2026-12-27')[0]).toBe('2026-12-21');
  expect(weekOf('2026-12-28')[0]).toBe('2026-12-28');
});

it('places a booking on its day in Vietnam and widens the hours for old bookings', () => {
  const placed = placeBooking(booking());
  expect(placed).toMatchObject({ date: TODAY, startMinute: 1080, endMinute: 1140 });
  const minutes = shownMinutes({ openMinute: 360, closeMinute: 1080 }, [placed]);
  expect([minutes[0], minutes.at(-1)]).toEqual([360, 1110]);
});

it('says what every half hour is', () => {
  const base = {
    date: TODAY,
    court: { id: 'c1', isActive: true },
    bookings: [placeBooking(booking())],
    hours: { openMinute: 360, closeMinute: 1320 },
    venueActive: true,
    today: TODAY,
    now: at('10:00'),
  };
  expect(cellAt({ ...base, minute: 1110 }).kind).toBe('booking');
  expect(cellAt({ ...base, minute: 1140 }).kind).toBe('free');
  expect(cellAt({ ...base, minute: 600 }).kind).toBe('past');
  expect(cellAt({ ...base, minute: 1320 }).kind).toBe('closed');
  expect(cellAt({ ...base, minute: 720, court: { id: 'c2', isActive: false } }).kind).toBe('off');
  expect(cellAt({ ...base, minute: 720, venueActive: false }).kind).toBe('off');
  expect(cellAt({ ...base, minute: 720, date: '2027-01-08' }).kind).toBe('free');
  expect(cellAt({ ...base, minute: 720, date: '2027-01-09' }).kind).toBe('far');
});

it.each([
  ['17:59', true, false],
  ['18:00', false, true],
  ['19:00', false, true],
])('at %s the owner may cancel: %s, and mark as missed: %s', (time, cancel, noShow) => {
  expect(canCancel(booking(), at(time))).toBe(cancel);
  expect(canMarkNoShow(booking(), at(time))).toBe(noShow);
});

it('allows marking a missed game until 24 hours after its end, but never a block', () => {
  expect(canMarkNoShow(booking({ status: 'COMPLETED' }), at('19:00', '2026-12-26'))).toBe(true);
  expect(canMarkNoShow(booking({ status: 'COMPLETED' }), at('19:01', '2026-12-26'))).toBe(false);
  expect(canMarkNoShow(booking({ source: 'BLOCK' }), at('18:30'))).toBe(false);
  expect(canMarkNoShow(booking({ status: 'NO_SHOW' }), at('18:30'))).toBe(false);
  expect(canCancel(booking({ status: 'PENDING_PAYMENT' }), at('10:00'))).toBe(false);
});
