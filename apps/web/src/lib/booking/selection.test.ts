import { toGridSlots, type GridSlot } from './grid-slots';
import {
  extendSelection,
  nextSelection,
  selectionFromLink,
  selectionPrice,
  shrinkSelection,
  type Selection,
} from './selection';

/** "18:30" -> 1110 */
const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const STATES = {
  '.': 'AVAILABLE',
  B: 'BOOKED',
  H: 'HELD',
  S: 'TOO_SHORT',
  P: 'PAST',
  C: 'CLOSED',
  N: 'NO_PRICE',
} as const;

/** One letter per half hour from 17:00: "...." is 17:00 to 19:00, all free. */
const day = (pattern: string): GridSlot[] =>
  [...pattern].map((letter, index) => ({
    startMinute: at('17:00') + index * 30,
    state: STATES[letter as keyof typeof STATES],
    price: letter === 'N' ? null : 60_000,
  }));

const FREE = day('............'); // 17:00 to 23:00
const sel = (start: string, end: string, courtId = 'A'): Selection => ({
  courtId,
  startMinute: at(start),
  endMinute: at(end),
});
const tap = (current: Selection | null, time: string, slots = FREE, courtId = 'A') =>
  nextSelection(current, { courtId, startMinute: at(time) }, slots);

describe('the first tap', () => {
  it('picks one hour from the tapped cell', () => {
    expect(tap(null, '18:00')).toEqual({ selection: sel('18:00', '19:00') });
  });

  it('picks the hour ending with the cell when the next one is not free', () => {
    // free 17:00-18:30, booked from 18:30
    expect(tap(null, '18:00', day('...BB'))).toEqual({ selection: sel('17:30', '18:30') });
  });

  it('picks the last hour of the day from the last cell', () => {
    expect(tap(null, '22:30')).toEqual({ selection: sel('22:00', '23:00') });
  });

  it('refuses a single free half hour', () => {
    expect(tap(null, '17:30', day('B.B'))).toEqual({
      selection: null,
      notice: { kind: 'TOO_SHORT' },
    });
  });

  it.each(['B', 'H', 'S', 'P', 'C', 'N'] as const)(
    'refuses a cell marked %s and says why, keeping the current selection',
    (letter) => {
      const current = sel('19:00', '20:00');
      expect(tap(current, '17:00', day(`${letter}...........`))).toEqual({
        selection: current,
        notice: { kind: 'NOT_FREE', state: STATES[letter], minute: at('17:00') },
      });
    },
  );
});

describe('stretching', () => {
  it('reaches 1.5 hours with a second tap on the next cell', () => {
    const first = tap(null, '18:00').selection;
    expect(tap(first, '19:00')).toEqual({ selection: sel('18:00', '19:30') });
  });

  it('stretches towards an earlier cell too', () => {
    expect(tap(sel('19:00', '20:00'), '17:30')).toEqual({ selection: sel('17:30', '20:00') });
  });

  it('allows exactly 4 hours and keeps the old selection beyond that', () => {
    const current = sel('17:00', '18:00');
    expect(tap(current, '20:30')).toEqual({ selection: sel('17:00', '21:00') });
    expect(tap(current, '21:00')).toEqual({ selection: current, notice: { kind: 'TOO_LONG' } });
  });

  it('starts again at the tapped cell when something in between is taken', () => {
    const slots = day('....B.......'); // booked at 19:00
    expect(tap(sel('17:00', '18:00'), '20:00', slots)).toEqual({
      selection: sel('20:00', '21:00'),
      notice: { kind: 'GAP', minute: at('20:00') },
    });
  });

  it('starts again rather than complaining about length when the far cell is also blocked', () => {
    const slots = day('..B.........');
    expect(tap(sel('17:00', '18:00'), '22:00', slots).selection).toEqual(sel('22:00', '23:00'));
  });

  it('keeps the old selection when the tapped cell is alone behind a block', () => {
    const slots = day('..B.B');
    const current = sel('17:00', '18:00');
    expect(tap(current, '18:30', slots)).toEqual({
      selection: current,
      notice: { kind: 'TOO_SHORT' },
    });
  });
});

describe('tapping inside the selection', () => {
  const current = sel('18:00', '20:00');

  it('takes the first or the last half hour off', () => {
    expect(tap(current, '18:00')).toEqual({ selection: sel('18:30', '20:00') });
    expect(tap(current, '19:30')).toEqual({ selection: sel('18:00', '19:30') });
  });

  it('ends the booking with a tapped cell in the middle', () => {
    expect(tap(current, '18:30')).toEqual({ selection: sel('18:00', '19:00') });
    expect(tap(current, '19:00')).toEqual({ selection: sel('18:00', '19:30') });
  });

  it('never goes under one hour', () => {
    const hour = sel('18:00', '19:00');
    for (const time of ['18:00', '18:30']) {
      expect(tap(hour, time)).toEqual({ selection: hour, notice: { kind: 'TOO_SHORT' } });
    }
  });
});

describe('another court', () => {
  it('starts a new selection there', () => {
    expect(tap(sel('18:00', '20:00'), '19:00', FREE, 'B')).toEqual({
      selection: sel('19:00', '20:00', 'B'),
    });
  });

  it('keeps the old selection when the tap cannot be used', () => {
    const current = sel('18:00', '19:00');
    expect(tap(current, '17:00', day('B...'), 'B').selection).toBe(current);
  });
});

describe('the + and - buttons', () => {
  it('adds half an hour after the end, or before the start when the end is blocked', () => {
    expect(extendSelection(sel('18:00', '19:00'), FREE)).toEqual(sel('18:00', '19:30'));
    const slots = day('....B'); // booked from 19:00
    expect(extendSelection(sel('18:00', '19:00'), slots)).toEqual(sel('17:30', '19:00'));
  });

  it('cannot go past 4 hours or into taken cells', () => {
    expect(extendSelection(sel('17:00', '21:00'), FREE)).toBeNull();
    expect(extendSelection(sel('17:30', '18:30'), day('B..B'))).toBeNull();
  });

  it('takes half an hour from the end but keeps one hour', () => {
    expect(shrinkSelection(sel('18:00', '19:30'))).toEqual(sel('18:00', '19:00'));
    expect(shrinkSelection(sel('18:00', '19:00'))).toBeNull();
  });
});

describe('selectionFromLink', () => {
  it('reads a start time alone as one hour', () => {
    expect(selectionFromLink({ courtId: 'A', startMinute: at('18:00') }, FREE)).toEqual(
      sel('18:00', '19:00'),
    );
  });

  it('gives nothing when any of the asked time is taken, without moving it', () => {
    const slots = day('...B');
    expect(selectionFromLink({ courtId: 'A', startMinute: at('18:00') }, slots)).toBeNull();
    expect(
      selectionFromLink({ courtId: 'A', startMinute: at('17:00'), endMinute: at('19:00') }, slots),
    ).toBeNull();
    expect(selectionFromLink({ courtId: 'A' }, slots)).toBeNull();
  });
});

it('adds up the prices of the selected half hours', () => {
  const slots = day('....').map((slot, index) => ({ ...slot, price: index < 2 ? 40_000 : 60_000 }));
  expect(selectionPrice(sel('17:30', '19:00'), slots)).toBe(160_000);
});

describe('toGridSlots', () => {
  const date = '2026-12-25';
  const slot = (time: string, status: string, price: number | null = 50_000) =>
    ({ startMinute: at(time), status, price }) as Parameters<typeof toGridSlots>[0][number];
  const nowAt = (time: string) => Date.parse(`${date}T${time}:00+07:00`);

  it('tells apart the three reasons behind UNAVAILABLE', () => {
    const slots = [
      slot('17:00', 'UNAVAILABLE'),
      slot('17:30', 'UNAVAILABLE', null),
      slot('18:00', 'UNAVAILABLE'),
    ];
    expect(toGridSlots(slots, date, nowAt('17:00')).map((cell) => cell.state)).toEqual([
      'PAST',
      'NO_PRICE',
      'CLOSED',
    ]);
  });

  it('turns a gap that time has cut to half an hour into "too short"', () => {
    const slots = [slot('18:00', 'AVAILABLE'), slot('18:30', 'AVAILABLE'), slot('19:00', 'BOOKED')];
    expect(toGridSlots(slots, date, nowAt('17:59')).map((cell) => cell.state)).toEqual([
      'AVAILABLE',
      'AVAILABLE',
      'BOOKED',
    ]);
    expect(toGridSlots(slots, date, nowAt('18:01')).map((cell) => cell.state)).toEqual([
      'PAST',
      'TOO_SHORT',
      'BOOKED',
    ]);
  });
});
