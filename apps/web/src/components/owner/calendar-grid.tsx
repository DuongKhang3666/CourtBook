// The three layouts of the owner calendar, all drawn by the same SlotGrid: a day with courts as
// rows (wide screens), a day of one court with an hour per row (phones), a week of one court.
import { SLOT_MINUTES, type Sport } from '@courtbook/shared';
import { SlotGrid } from '@/components/booking/slot-grid';
import { formatDate, formatMinute } from '@/lib/format';
import { instantOf } from '@/lib/booking/grid-slots';
import {
  cellAt,
  type CalendarState,
  type PlacedBooking,
  isPicked,
  type PickedRange,
} from '@/lib/owner/calendar';
import { SPORT_BACKGROUNDS } from '@/lib/venues/sports';
import { buildOwnerCells, isOpen, type OwnerPlace } from './calendar-cells';

type Court = { id: string; name: string; sport: Sport; isActive: boolean };

export type GridData = {
  openMinute: number;
  closeMinute: number;
  /** The half hours that are drawn (see shownMinutes) */
  minutes: number[];
  bookings: PlacedBooking[];
  venueActive: boolean;
  today: string;
  now: number;
  /** The free cell or booking that the panel is about */
  state: Pick<CalendarState, 'add' | 'bookingId'>;
  /** The times the form for a free cell has chosen */
  picked: PickedRange | null;
  onPick: (place: NonNullable<OwnerPlace>) => void;
  onClear: () => void;
};

function placeOf(data: GridData, court: Court, date: string, minute: number): OwnerPlace {
  return { court, date, minute, cell: cellAt({ ...data, court, date, minute, hours: data }) };
}

function isSelected({ state, picked }: GridData, place: NonNullable<OwnerPlace>) {
  if (place.cell.kind === 'booking') return place.cell.booking.id === state.bookingId;
  const { add } = state;
  if (add === null) return false;
  if (picked) return isPicked(picked, place.court.id, place.date, place.minute);
  return add.courtId === place.court.id && add.date === place.date && add.minute === place.minute;
}

const cellsOf = (
  data: GridData,
  places: OwnerPlace[][],
  along: 'row' | 'column',
  cellClassName: string,
) =>
  buildOwnerCells({
    places,
    along,
    today: data.today,
    selected: (place) => isSelected(data, place),
    cellClassName,
    onPick: data.onPick,
  });

/** Tab enters the grid at the first free time, otherwise at the first booking. */
function preferredKey(places: OwnerPlace[][]) {
  const all = places.flat().filter((place) => place !== null);
  const place =
    all.find((item) => item.cell.kind === 'free') ??
    all.find((item) => isOpen(item.cell)) ??
    all.find((item) => item.cell.kind === 'booking');
  return place && `${place.court.id}:${place.date}:${place.minute}`;
}

export function CourtRowsCalendar({
  courts,
  date,
  ...data
}: GridData & { courts: Court[]; date: string }) {
  const places = courts.map((court) =>
    data.minutes.map((minute) => placeOf(data, court, date, minute)),
  );
  const cells = cellsOf(data, places, 'row', 'h-14');
  // Opens at the current time, or at the first booking of another day
  const interesting = data.minutes.findIndex((minute, index) =>
    date === data.today
      ? instantOf(date, minute + SLOT_MINUTES) > data.now
      : places.some((row) => row[index]?.cell.kind === 'booking'),
  );

  return (
    <SlotGrid
      label="Lịch trong ngày của các sân"
      corner={<span className="sr-only">Sân</span>}
      columns={data.minutes.map((minute) => ({
        key: String(minute),
        header: formatMinute(minute),
      }))}
      rows={courts.map((court, index) => ({
        key: court.id,
        header: (
          <span className="flex items-center gap-1.5 text-sm leading-4">
            <span
              aria-hidden="true"
              className={`size-3 shrink-0 ${SPORT_BACKGROUNDS[court.sport]}`}
            />
            <span className="line-clamp-3 wrap-anywhere" title={court.name}>
              {court.name}
              {!court.isActive && ' (đã tắt)'}
            </span>
          </span>
        ),
        cells: cells[index]!,
      }))}
      rowHeaderWidth="9rem"
      columnWidth="3.5rem"
      preferredKey={preferredKey(places)}
      scrollToColumn={Math.max(0, interesting - 1)}
      scrollResetKey={date}
      onEscape={data.onClear}
    />
  );
}

export function HourRowsCalendar({
  court,
  date,
  ...data
}: GridData & { court: Court; date: string }) {
  const first = data.minutes[0]!;
  const last = data.minutes.at(-1)!;
  const hours = Array.from(
    { length: Math.floor(last / 60) - Math.floor(first / 60) + 1 },
    (_, index) => Math.floor(first / 60) + index,
  );
  const places = hours.map((hour) =>
    [0, SLOT_MINUTES].map((offset) => {
      const minute = hour * 60 + offset;
      return minute >= first && minute <= last ? placeOf(data, court, date, minute) : null;
    }),
  );
  const cells = cellsOf(data, places, 'row', 'h-14');

  return (
    <SlotGrid
      label={`Lịch trong ngày của ${court.name}`}
      corner="Giờ"
      columns={[
        { key: '00', header: ':00' },
        { key: '30', header: ':30' },
      ]}
      rows={hours.map((hour, index) => ({
        key: String(hour),
        header: <span className="type-numeric">{String(hour).padStart(2, '0')}</span>,
        cells: cells[index]!,
      }))}
      rowHeaderWidth="2.75rem"
      preferredKey={preferredKey(places)}
      onEscape={data.onClear}
    />
  );
}

export function WeekCalendar({
  court,
  days,
  ...data
}: GridData & { court: Court; days: string[] }) {
  const places = data.minutes.map((minute) =>
    days.map((date) => placeOf(data, court, date, minute)),
  );
  const cells = cellsOf(data, places, 'column', 'h-11');

  return (
    <SlotGrid
      label={`Lịch trong tuần của ${court.name}`}
      corner="Giờ"
      columns={days.map((date) => ({
        key: date,
        header: (
          <span className={date === data.today ? 'border-b-2 border-ink font-bold' : undefined}>
            {formatDate(date)}
          </span>
        ),
      }))}
      rows={data.minutes.map((minute, index) => ({
        key: String(minute),
        header: <span className="type-numeric text-xs">{formatMinute(minute)}</span>,
        cells: cells[index]!,
      }))}
      rowHeaderWidth="3.25rem"
      preferredKey={preferredKey(places)}
      onEscape={data.onClear}
    />
  );
}
