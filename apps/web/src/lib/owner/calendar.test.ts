import type { OwnerBooking } from '@courtbook/shared';
import {
  calendarHref,
  canCancel,
  canMarkNoShow,
  cellAt,
  firstMinuteAfter,
  isPicked,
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

const COURT = { id: 'c1', isActive: true };
const day = (patch: Partial<Parameters<typeof cellAt>[0]> = {}) => ({
  date: TODAY,
  court: COURT,
  bookings: [],
  hours: { openMinute: 360, closeMinute: 1320 },
  venueActive: true,
  today: TODAY,
  now: at('10:10'),
  ...patch,
});
const kindAt = (time: number, patch: Partial<Parameters<typeof cellAt>[0]> = {}) =>
  cellAt({ ...day(patch), minute: time }).kind;

it('says what every half hour is', () => {
  const bookings = [placeBooking(booking())];
  expect(kindAt(1110, { bookings })).toBe('booking');
  expect(kindAt(1140, { bookings })).toBe('free');
  expect(kindAt(300)).toBe('past');
  expect(kindAt(1320)).toBe('closed');
  expect(kindAt(720, { court: { id: 'c2', isActive: false } })).toBe('off');
  expect(kindAt(720, { venueActive: false })).toBe('off');
});

it('takes a half hour that has started for a walk-in while its booking can still be running', () => {
  // 10:10 now: a booking from 06:30 can last until 10:30, one from 06:00 is over at 10:00
  expect(kindAt(390)).toBe('started');
  expect(kindAt(360)).toBe('past');
  expect(kindAt(600)).toBe('started');
  expect(kindAt(630)).toBe('free');
  // Exactly 10:00: a booking from 06:00 has just ended
  expect(kindAt(360, { now: at('10:00') })).toBe('past');
});

it('does not offer a started half hour when the next booking leaves too little before now', () => {
  const next = (time: string) => [
    placeBooking(
      booking({
        startAt: new Date(at(time)).toISOString(),
        endAt: new Date(at('12:00')).toISOString(),
      }),
    ),
  ];
  // 09:00 to 10:00 is over, 09:00 to 10:30 is not
  expect(kindAt(540, { bookings: next('10:00') })).toBe('past');
  expect(kindAt(540, { bookings: next('10:30') })).toBe('started');
  // Less than an hour before the next booking
  expect(kindAt(600, { bookings: next('10:30') })).toBe('past');
});

it('keeps the closing time in mind late at night, and the day before is over at midnight', () => {
  const hours = { openMinute: 360, closeMinute: 1440 };
  expect(kindAt(1380, { hours, now: at('23:59') })).toBe('started');
  expect(kindAt(1350, { hours, now: at('23:59') })).toBe('started');
  const midnight = { hours, now: at('00:00', '2026-12-26'), today: '2026-12-26' };
  expect(kindAt(1380, { ...midnight })).toBe('past');
});

it('only blocks from the 15th to the 90th day ahead', () => {
  expect(kindAt(720, { date: '2027-01-08' })).toBe('free');
  expect(kindAt(720, { date: '2027-01-09' })).toBe('block-only');
  expect(kindAt(720, { date: '2027-03-25' })).toBe('block-only');
  expect(kindAt(720, { date: '2027-03-26' })).toBe('far');
});

it.each([
  ['2026-12-24', '10:00', Infinity],
  ['2026-12-25', '10:00', 630],
  ['2026-12-25', '10:10', 630],
  ['2026-12-25', '23:30', 1440],
  ['2026-12-26', '10:00', 0],
])('the first half hour of %s still ahead at %s is minute %s', (date, time, minute) => {
  expect(firstMinuteAfter(date, at(time))).toBe(minute);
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

it('keeps the last half hour before closing open while a game that covers it is running', () => {
  const hours = { openMinute: 360, closeMinute: 1440 };
  const late = { hours, now: at('23:40') };
  // The form moves such a booking back to 23:00 to 24:00
  expect(kindAt(1410, late)).toBe('started');
  const taken = placeBooking(
    booking({
      startAt: new Date(at('22:00')).toISOString(),
      endAt: new Date(at('23:30')).toISOString(),
    }),
  );
  expect(kindAt(1410, { ...late, bookings: [taken] })).toBe('past');
});

it('marks every half hour of the chosen range, on its court and day only', () => {
  const picked = { courtId: 'c1', date: TODAY, startMinute: 450, endMinute: 540 };
  const at = (minute: number, courtId = 'c1', date = TODAY) =>
    isPicked(picked, courtId, date, minute);
  expect([420, 450, 480, 510, 540].map((minute) => at(minute))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
  expect(at(450, 'c2')).toBe(false);
  expect(at(450, 'c1', '2026-12-26')).toBe(false);
  expect(isPicked(null, 'c1', TODAY, 450)).toBe(false);
});
