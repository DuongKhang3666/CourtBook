// The availability answer turned into what the grid shows. The API has one "UNAVAILABLE" state;
// a customer needs to know whether that time is over, has no price or is closed.
import {
  APP_UTC_OFFSET,
  MIN_BOOKING_MINUTES,
  SLOT_MINUTES,
  type AvailabilityResponse,
  type Slot,
} from '@courtbook/shared';

export type CellState =
  'AVAILABLE' | 'HELD' | 'BOOKED' | 'TOO_SHORT' | 'PAST' | 'CLOSED' | 'NO_PRICE';

export type GridSlot = {
  startMinute: number;
  state: CellState;
  /** Price of these 30 minutes. Null when none is set. */
  price: number | null;
};

/** The moment `minute` minutes after midnight of `date` in Vietnam, in milliseconds. */
export const instantOf = (date: string, minute: number) =>
  Date.parse(`${date}T00:00:00${APP_UTC_OFFSET}`) + minute * 60_000;

/**
 * The time on the server right now. The clock of the device may be wrong by hours, so it only
 * measures how long ago the answer arrived.
 */
export const serverNow = (serverTime: string, receivedAt: number, deviceNow: number) =>
  Date.parse(serverTime) + Math.max(0, deviceNow - receivedAt);

/** `now` is the server time, so cells turn into "past" between two refreshes too. */
export function toGridSlots(slots: readonly Slot[], date: string, now: number): GridSlot[] {
  const cells = slots.map(({ startMinute, status, price }): GridSlot => {
    let state: CellState;
    if (instantOf(date, startMinute) <= now) state = 'PAST';
    else if (status === 'UNAVAILABLE') state = price === null ? 'NO_PRICE' : 'CLOSED';
    else state = status;
    return { startMinute, price, state };
  });
  return markShortGaps(cells);
}

/** Time passing can cut a free gap down to less than the shortest booking. */
function markShortGaps(cells: GridSlot[]) {
  const needed = MIN_BOOKING_MINUTES / SLOT_MINUTES;
  let gapStart = 0;
  for (let index = 0; index <= cells.length; index++) {
    if (cells[index]?.state === 'AVAILABLE') continue;
    if (index - gapStart < needed) {
      for (const cell of cells.slice(gapStart, index)) cell.state = 'TOO_SHORT';
    }
    gapStart = index + 1;
  }
  return cells;
}

export type CourtCells = AvailabilityResponse['courts'][number] & { cells: GridSlot[] };

export const toCourtCells = (courts: AvailabilityResponse['courts'], date: string, now: number) =>
  courts.map((court): CourtCells => ({ ...court, cells: toGridSlots(court.slots, date, now) }));

/**
 * Prices above the cheapest one of that court and day are "peak" prices, which the grid marks so
 * that they can be spotted without comparing numbers.
 */
export function cheapestPrice(cells: readonly GridSlot[]) {
  const prices = cells.flatMap((cell) => (cell.price === null ? [] : [cell.price]));
  return prices.length > 0 ? Math.min(...prices) : null;
}
