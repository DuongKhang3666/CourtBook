// The chosen date, court and time live in the URL of the venue page (spec 12.4), so they survive a
// reload, the trip through the login page and sharing the link:
//
//   /venues/<slug>?date=2026-12-24&court=<court id>&start=18:00&end=19:30
import {
  idSchema,
  MAX_BOOKING_MINUTES,
  MIN_BOOKING_MINUTES,
  MINUTES_PER_DAY,
  type Court,
} from '@courtbook/shared';
import { formatMinute } from '@/lib/format';
import { firstValue, type SearchParams } from '@/lib/search-params';
import { bookableDates } from './dates';

export type BookingSelection = {
  date: string;
  /** Only the following three are optional, and each needs the one before it */
  courtId?: string;
  startMinute?: number;
  endMinute?: number;
};

/** "18:30" -> 1110. Only full and half hours, "24:00" being the end of the day. */
function parseTime(value: string | undefined) {
  const match = /^(\d{2}):(00|30)$/.exec(value ?? '');
  if (!match) return undefined;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute <= MINUTES_PER_DAY ? minute : undefined;
}

/** Keeps the parts of the URL that make sense and drops the rest. Never fails. */
export function parseBookingSelection(params: SearchParams, today: string): BookingSelection {
  const date = firstValue(params.date);
  const dates = bookableDates(today);
  const selection: BookingSelection = { date: date && dates.includes(date) ? date : today };

  const court = idSchema.safeParse(firstValue(params.court));
  if (!court.success) return selection;
  selection.courtId = court.data;

  const start = parseTime(firstValue(params.start));
  if (start === undefined || start >= MINUTES_PER_DAY) return selection;
  selection.startMinute = start;

  const end = parseTime(firstValue(params.end));
  const length = (end ?? 0) - start;
  if (length >= MIN_BOOKING_MINUTES && length <= MAX_BOOKING_MINUTES) selection.endMinute = end;
  return selection;
}

/** A court of another venue, or one that is closed now, takes its times with it. */
export function onlyCourtsOf(selection: BookingSelection, courts: Court[]): BookingSelection {
  const known = courts.some((court) => court.id === selection.courtId);
  return known ? selection : { date: selection.date };
}

/** The way to write the URL that `parseBookingSelection` reads. */
export function venueHref(slug: string, selection: Partial<BookingSelection> = {}) {
  const { date, courtId, startMinute, endMinute } = selection;
  const query = [
    date && `date=${date}`,
    courtId && `court=${courtId}`,
    startMinute !== undefined && `start=${formatMinute(startMinute)}`,
    endMinute !== undefined && `end=${formatMinute(endMinute)}`,
  ]
    .filter(Boolean)
    .join('&');
  return `/venues/${encodeURIComponent(slug)}${query && `?${query}`}`;
}
