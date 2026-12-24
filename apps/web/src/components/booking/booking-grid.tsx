// The two layouts of the public grid (spec 12.3): courts as rows on wide screens, one court with
// an hour per row on phones.
import { SLOT_MINUTES } from '@courtbook/shared';
import type { CourtCells } from '@/lib/booking/grid-slots';
import type { Selection } from '@/lib/booking/selection';
import { formatMinute } from '@/lib/format';
import { SPORT_BACKGROUNDS } from '@/lib/venues/sports';
import { buildCells } from './court-cells';
import { SlotGrid } from './slot-grid';

type Common = {
  openMinute: number;
  closeMinute: number;
  selection: Selection | null;
  onPick: (court: CourtCells, minute: number) => void;
  onClear: () => void;
};

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.max(0, Math.ceil((to - from) / step)) }, (_, i) => from + i * step);

export function CourtRowsGrid({
  courts,
  date,
  openMinute,
  closeMinute,
  selection,
  onPick,
  onClear,
}: Common & { courts: CourtCells[]; date: string }) {
  const minutes = range(openMinute, closeMinute, SLOT_MINUTES);
  const cells = buildCells({
    places: courts.map((court) => minutes.map((minute) => ({ court, minute }))),
    selection,
    cellClassName: 'h-14',
    onPick,
  });
  // Opens where there is something to book (or where the chosen time is)
  const firstFree = minutes.findIndex((_, index) =>
    courts.some((court) => court.cells[index]?.state === 'AVAILABLE'),
  );
  const scrollTo = selection ? minutes.indexOf(selection.startMinute) : firstFree;

  return (
    <SlotGrid
      label="Giờ trống của các sân"
      corner={<span className="sr-only">Sân</span>}
      columns={minutes.map((minute) => ({ key: String(minute), header: formatMinute(minute) }))}
      rows={courts.map((court, index) => ({
        key: court.id,
        header: (
          <span className="flex items-center gap-1.5 text-sm leading-4">
            <span
              aria-hidden="true"
              className={`size-3 shrink-0 ${SPORT_BACKGROUNDS[court.sport]}`}
            />
            <span className="line-clamp-2 wrap-anywhere" title={court.name}>
              {court.name}
            </span>
          </span>
        ),
        cells: cells[index]!,
      }))}
      rowHeaderWidth="9rem"
      columnWidth="3.5rem"
      preferredKey={preferredKey(courts, selection)}
      scrollToColumn={Math.max(0, scrollTo - 1)}
      scrollResetKey={date}
      onEscape={onClear}
    />
  );
}

export function HourRowsGrid({
  court,
  openMinute,
  closeMinute,
  selection,
  onPick,
  onClear,
  fromHour,
}: Common & {
  court: CourtCells;
  /** Rows before this hour are left out (they are over) */
  fromHour: number;
}) {
  const hours = range(fromHour, Math.ceil(closeMinute / 60), 1);
  const cells = buildCells({
    places: hours.map((hour) =>
      [0, SLOT_MINUTES].map((offset) => {
        const minute = hour * 60 + offset;
        return minute >= openMinute && minute < closeMinute ? { court, minute } : null;
      }),
    ),
    selection,
    cellClassName: 'h-12',
    onPick,
  });

  return (
    <SlotGrid
      label={`Giờ trống của ${court.name}`}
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
      preferredKey={preferredKey([court], selection)}
      onEscape={onClear}
    />
  );
}

/** Tab enters the grid at the chosen time, otherwise at the first free one. */
function preferredKey(courts: CourtCells[], selection: Selection | null) {
  const chosen = courts.find((court) => court.id === selection?.courtId);
  if (chosen) return `${chosen.id}:${selection!.startMinute}`;
  for (const court of courts) {
    const free = court.cells.find((cell) => cell.state === 'AVAILABLE');
    if (free) return `${court.id}:${free.startMinute}`;
  }
  return undefined;
}
