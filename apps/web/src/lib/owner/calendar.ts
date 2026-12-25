// The owner's calendar without its drawing: what the address says, what each half hour is, and
// what can still be done with a booking. The API decides; these rules only choose what to offer.
import {
  dateSchema,
  MAX_ADVANCE_DAYS,
  SLOT_MINUTES,
  type CalendarResponse,
  type OwnerBooking,
} from '@courtbook/shared';
import { addDays, vietnamMoment } from '@/lib/format';
import { instantOf } from '@/lib/booking/grid-slots';

export type NewAt = { courtId: string; date: string; minute: number };

export type CalendarState = {
  venueId: string | null;
  date: string;
  view: 'day' | 'week';
  /** The court of the week view */
  courtId: string | null;
  /** The free half hour a booking or block is being made at */
  add: NewAt | null;
  /** The booking that is opened */
  bookingId: string | null;
};

const isDate = (text: string) => dateSchema.safeParse(text).success;

function parseNewAt(text: string | null): NewAt | null {
  const [courtId, date, minute] = text?.split('_') ?? [];
  const at = Number(minute);
  if (!courtId || !date || !isDate(date) || !Number.isInteger(at)) return null;
  return at >= 0 && at < 1440 && at % SLOT_MINUTES === 0 ? { courtId, date, minute: at } : null;
}

export function parseCalendar(
  params: { get(name: string): string | null },
  today: string,
): CalendarState {
  const date = params.get('date');
  return {
    venueId: params.get('venue'),
    date: date && isDate(date) ? date : today,
    view: params.get('view') === 'week' ? 'week' : 'day',
    courtId: params.get('court'),
    add: parseNewAt(params.get('new')),
    bookingId: params.get('booking'),
  };
}

export function calendarHref(state: Partial<CalendarState>, today: string) {
  const { venueId, date, view, courtId, add, bookingId } = state;
  const query = new URLSearchParams({
    ...(venueId && { venue: venueId }),
    ...(date && date !== today && { date }),
    ...(view === 'week' && { view }),
    ...(courtId && { court: courtId }),
    ...(add && { new: `${add.courtId}_${add.date}_${add.minute}` }),
    ...(bookingId && { booking: bookingId }),
  }).toString();
  return `/owner/calendar${query && `?${query}`}`;
}

/** Monday to Sunday around `date`. */
export function weekOf(date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const monday = addDays(date, -((weekday + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

export type PlacedBooking = OwnerBooking & {
  date: string;
  startMinute: number;
  endMinute: number;
};

export function placeBooking(booking: OwnerBooking): PlacedBooking {
  const { date, minute } = vietnamMoment(booking.startAt);
  const length = (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;
  return { ...booking, date, startMinute: minute, endMinute: minute + length };
}

/** The opening hours, stretched over bookings made before the hours were narrowed. */
export function shownMinutes(
  { openMinute, closeMinute }: Pick<CalendarResponse, 'openMinute' | 'closeMinute'>,
  bookings: readonly PlacedBooking[],
) {
  const from = Math.min(openMinute, ...bookings.map((booking) => booking.startMinute));
  const to = Math.max(closeMinute, ...bookings.map((booking) => booking.endMinute));
  return Array.from(
    { length: (to - from) / SLOT_MINUTES },
    (_, index) => from + index * SLOT_MINUTES,
  );
}

export type OwnerCell =
  | { kind: 'booking'; booking: PlacedBooking }
  /** Free and can be taken */
  | { kind: 'free' }
  /** Free but not to be taken, and why */
  | { kind: 'past' | 'closed' | 'far' | 'off' };

export function cellAt({
  date,
  minute,
  court,
  bookings,
  hours,
  venueActive,
  today,
  now,
}: {
  date: string;
  minute: number;
  court: { id: string; isActive: boolean };
  bookings: readonly PlacedBooking[];
  hours: Pick<CalendarResponse, 'openMinute' | 'closeMinute'>;
  venueActive: boolean;
  today: string;
  now: number;
}): OwnerCell {
  const booking = bookings.find(
    (item) =>
      item.courtId === court.id &&
      item.date === date &&
      item.startMinute <= minute &&
      minute < item.endMinute,
  );
  if (booking) return { kind: 'booking', booking };
  if (instantOf(date, minute) <= now) return { kind: 'past' };
  if (minute < hours.openMinute || minute >= hours.closeMinute) return { kind: 'closed' };
  if (!court.isActive || !venueActive) return { kind: 'off' };
  if (date > addDays(today, MAX_ADVANCE_DAYS)) return { kind: 'far' };
  return { kind: 'free' };
}

/** Before the game, and not while the customer is paying. A block is "unblocked" this way. */
export const canCancel = (booking: OwnerBooking, now: number) =>
  booking.status === 'CONFIRMED' && Date.parse(booking.startAt) > now;

const NO_SHOW_MS = 24 * 60 * 60 * 1000;

/** From the start of the game until 24 hours after its end. */
export const canMarkNoShow = (booking: OwnerBooking, now: number) =>
  booking.source !== 'BLOCK' &&
  (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED') &&
  Date.parse(booking.startAt) <= now &&
  now <= Date.parse(booking.endAt) + NO_SHOW_MS;
