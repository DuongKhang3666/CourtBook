// Picking the time of a booking: one court, neighbouring half hours, 1 to 4 hours (spec 12.3).
// Pure functions, so every rule is tested without a browser.
import { MAX_BOOKING_MINUTES, MIN_BOOKING_MINUTES, SLOT_MINUTES } from '@courtbook/shared';
import type { CellState, GridSlot } from './grid-slots';

export type Selection = { courtId: string; startMinute: number; endMinute: number };

export type Notice =
  /** The tapped cell itself cannot be booked */
  | { kind: 'NOT_FREE'; state: Exclude<CellState, 'AVAILABLE'>; minute: number }
  /** Something between the old selection and the tapped cell is not free: started again there */
  | { kind: 'GAP'; minute: number }
  | { kind: 'TOO_LONG' }
  | { kind: 'TOO_SHORT' };

export type SelectionResult = { selection: Selection | null; notice?: Notice };

const cellAt = (slots: readonly GridSlot[], minute: number) =>
  slots.find((slot) => slot.startMinute === minute);

const isFree = (slots: readonly GridSlot[], minute: number) =>
  cellAt(slots, minute)?.state === 'AVAILABLE';

export function isRangeFree(slots: readonly GridSlot[], startMinute: number, endMinute: number) {
  for (let minute = startMinute; minute < endMinute; minute += SLOT_MINUTES) {
    if (!isFree(slots, minute)) return false;
  }
  return true;
}

export const isInSelection = (selection: Selection | null, courtId: string, minute: number) =>
  selection?.courtId === courtId && minute >= selection.startMinute && minute < selection.endMinute;

/** A fresh booking of the shortest length from the tapped cell, or ending with it. */
function startAt(
  current: Selection | null,
  courtId: string,
  minute: number,
  slots: readonly GridSlot[],
): SelectionResult {
  for (const start of [minute, minute - SLOT_MINUTES]) {
    const end = start + MIN_BOOKING_MINUTES;
    if (isRangeFree(slots, start, end)) {
      return { selection: { courtId, startMinute: start, endMinute: end } };
    }
  }
  return { selection: current, notice: { kind: 'TOO_SHORT' } };
}

/**
 * The selection after tapping one cell. `slots` are the cells of the tapped court.
 *
 * - first tap, or a tap on another court: 1 hour from that cell (or the hour ending with it)
 * - tap outside the selection: stretch to that cell, unless something in between is taken (then
 *   start again there) or it would be over 4 hours (then keep the old one)
 * - tap on the first or last cell of the selection: take that half hour off, keeping 1 hour
 * - tap on a cell in the middle: end the booking with that cell
 */
export function nextSelection(
  current: Selection | null,
  clicked: { courtId: string; startMinute: number },
  slots: readonly GridSlot[],
): SelectionResult {
  const { courtId, startMinute: minute } = clicked;
  const cell = cellAt(slots, minute);
  if (!cell) return { selection: current };
  if (cell.state !== 'AVAILABLE') {
    return { selection: current, notice: { kind: 'NOT_FREE', state: cell.state, minute } };
  }
  if (current?.courtId !== courtId) return startAt(current, courtId, minute, slots);

  const { startMinute, endMinute } = current;
  if (isInSelection(current, courtId, minute)) {
    const isFirst = minute === startMinute;
    const isLast = minute === endMinute - SLOT_MINUTES;
    if (!isFirst && !isLast) {
      return { selection: { ...current, endMinute: minute + SLOT_MINUTES } };
    }
    if (endMinute - startMinute <= MIN_BOOKING_MINUTES) {
      return { selection: current, notice: { kind: 'TOO_SHORT' } };
    }
    return {
      selection: isFirst
        ? { ...current, startMinute: startMinute + SLOT_MINUTES }
        : { ...current, endMinute: endMinute - SLOT_MINUTES },
    };
  }

  const from = Math.min(startMinute, minute);
  const to = Math.max(endMinute, minute + SLOT_MINUTES);
  if (!isRangeFree(slots, from, to)) {
    const fresh = startAt(current, courtId, minute, slots);
    return fresh.notice ? fresh : { ...fresh, notice: { kind: 'GAP', minute } };
  }
  if (to - from > MAX_BOOKING_MINUTES) return { selection: current, notice: { kind: 'TOO_LONG' } };
  return { selection: { courtId, startMinute: from, endMinute: to } };
}

/** Half an hour more: after the end if that is free, otherwise before the start. */
export function extendSelection(selection: Selection, slots: readonly GridSlot[]) {
  const { startMinute, endMinute } = selection;
  if (endMinute - startMinute >= MAX_BOOKING_MINUTES) return null;
  if (isFree(slots, endMinute)) return { ...selection, endMinute: endMinute + SLOT_MINUTES };
  const earlier = startMinute - SLOT_MINUTES;
  return isFree(slots, earlier) ? { ...selection, startMinute: earlier } : null;
}

/** Half an hour less, taken from the end. */
export function shrinkSelection(selection: Selection) {
  const { startMinute, endMinute } = selection;
  if (endMinute - startMinute <= MIN_BOOKING_MINUTES) return null;
  return { ...selection, endMinute: endMinute - SLOT_MINUTES };
}

/**
 * The selection a link asks for, if it is still free. A link from a venue card has a start time
 * only, which means the shortest booking from there.
 */
export function selectionFromLink(
  link: { courtId?: string; startMinute?: number; endMinute?: number },
  slots: readonly GridSlot[],
): Selection | null {
  const { courtId, startMinute } = link;
  if (courtId === undefined || startMinute === undefined) return null;
  const endMinute = link.endMinute ?? startMinute + MIN_BOOKING_MINUTES;
  return isRangeFree(slots, startMinute, endMinute) ? { courtId, startMinute, endMinute } : null;
}

/** Sum of the cell prices, shown until the API has quoted the official amounts. */
export function selectionPrice(selection: Selection, slots: readonly GridSlot[]) {
  let total = 0;
  for (let m = selection.startMinute; m < selection.endMinute; m += SLOT_MINUTES) {
    total += cellAt(slots, m)?.price ?? 0;
  }
  return total;
}
