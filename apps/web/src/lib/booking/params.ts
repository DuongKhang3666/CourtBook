// The chosen date, court and time live in the URL of the venue page (spec 12.4), so they survive a
// reload, the trip through the login page and sharing the link:
//
//   /venues/<slug>?date=2026-12-24&court=<court id>&start=18:00&end=19:30
import {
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

/** Why times that were in the link are gone. The page must say so, or people book the wrong one. */
export type UrlProblem =
  /** The date is over, too far ahead or not a date: it became today */
  | 'DATE'
  /** The times are outside the opening hours of the venue */
  | 'HOURS';

type Venue = { courts: Court[]; openMinute: number; closeMinute: number };

/**
 * Keeps the parts of the URL that make sense for this venue and drops the rest. Never fails.
 * Times are only kept together with the day they were picked for.
 */
export function parseBookingSelection(
  params: SearchParams,
  today: string,
  venue: Venue,
): { selection: BookingSelection; problem?: UrlProblem } {
  const asked = firstValue(params.date);
  const dateReplaced = Boolean(asked) && !bookableDates(today).includes(asked!);
  const selection: BookingSelection = { date: asked && !dateReplaced ? asked : today };
  const result = { selection, problem: dateReplaced ? ('DATE' as const) : undefined };

  // A court of another venue, or one that is closed now, takes its times with it
  const courtId = firstValue(params.court);
  if (!venue.courts.some((court) => court.id === courtId)) return result;
  selection.courtId = courtId;
  if (dateReplaced) return result;

  const start = parseTime(firstValue(params.start));
  if (start === undefined) return result;
  const end = parseTime(firstValue(params.end));
  const length = (end ?? 0) - start;
  const hasEnd = length >= MIN_BOOKING_MINUTES && length <= MAX_BOOKING_MINUTES;

  if (start < venue.openMinute || (hasEnd ? end! : start) >= venue.closeMinute + Number(hasEnd)) {
    return { selection, problem: 'HOURS' };
  }
  selection.startMinute = start;
  if (hasEnd) selection.endMinute = end;
  return result;
}

/** The day and time chosen on the venue page that a way back from the login leads to. */
export function pickedFromReturnPath(path: string | null | undefined) {
  const query = /^\/venues\/[^/?]+\?(.*)$/.exec(path ?? '')?.[1];
  const params = new URLSearchParams(query);
  const date = params.get('date');
  const startMinute = parseTime(params.get('start') ?? undefined);
  const endMinute = parseTime(params.get('end') ?? undefined);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (startMinute === undefined || endMinute === undefined || endMinute <= startMinute) return null;
  return { date, startMinute, endMinute };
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
