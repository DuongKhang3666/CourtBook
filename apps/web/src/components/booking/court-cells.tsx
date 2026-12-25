// What the public grid shows in each cell: the state of the slot in words, color and pattern.
// Both layouts (courts as rows on wide screens, hours as rows on phones) build their cells here.
import { SLOT_MINUTES, type Sport } from '@courtbook/shared';
import { cn } from 'cn';
import { Check, TrendingUp } from 'lucide-react';
import { cheapestPrice, type CellState, type CourtCells } from '@/lib/booking/grid-slots';
import { isInSelection, type Selection } from '@/lib/booking/selection';
import { formatMinute, formatMoney, formatShortMoney, formatTimeRangeOfDay } from '@/lib/format';
import { SPORT_BACKGROUNDS, SPORT_BORDERS } from '@/lib/venues/sports';
import type { GridCell } from './slot-grid';

/** Short words written over a run of cells. Free cells show their price instead. */
export const STATE_TEXT: Record<Exclude<CellState, 'AVAILABLE'>, string> = {
  BOOKED: 'Đã đặt',
  HELD: 'Đang giữ',
  YOURS: 'Bạn giữ',
  TOO_SHORT: 'Dưới 1 giờ',
  PAST: 'Đã qua',
  CLOSED: 'Không mở',
  NO_PRICE: 'Chưa giá',
};

const SPOKEN: Record<CellState, string> = {
  AVAILABLE: 'còn trống',
  BOOKED: 'đã đặt',
  HELD: 'đang có người giữ',
  YOURS: 'bạn đang giữ',
  TOO_SHORT: 'trống dưới 1 giờ, không đặt được',
  PAST: 'đã qua',
  CLOSED: 'không mở',
  NO_PRICE: 'chưa có giá, không đặt được',
};

export function stateClassName(state: CellState, sport: Sport) {
  switch (state) {
    case 'AVAILABLE':
      return `border border-line text-line hover:brightness-90 ${SPORT_BACKGROUNDS[sport]}`;
    case 'BOOKED':
      return 'border border-line bg-court-cover bg-hatch';
    case 'HELD':
    case 'YOURS':
      // No width here: the outline goes around the whole block, see outlineOf
      return 'border-dashed border-muted-foreground bg-court-cover';
    case 'TOO_SHORT':
      return `border-2 bg-ground ${SPORT_BORDERS[sport]}`;
    default:
      return 'border border-line bg-ground text-muted-foreground';
  }
}

export const SELECTED_CLASS =
  'border-ink bg-ball text-ink transition-colors duration-150 motion-reduce:transition-none';

/** States whose outline goes around a whole block of cells, not around each cell */
const OUTLINED: Run['kind'][] = ['HELD', 'YOURS', 'SELECTED'];

/** Neighbouring cells of one visual row that look alike, so that they can share one label. */
type Run = { first: number; length: number; kind: CellState | 'SELECTED' };

function runsOf(kinds: (Run['kind'] | null)[]) {
  const runs: Run[] = [];
  kinds.forEach((kind, index) => {
    const last = runs.at(-1);
    if (!kind) return;
    if (last && last.kind === kind && last.first + last.length === index) last.length++;
    else runs.push({ first: index, length: 1, kind });
  });
  return runs;
}

/** A label centered over a whole run, drawn by its first cell. */
function RunLabel({ length, children }: { length: number; children: React.ReactNode }) {
  return (
    <span
      className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center justify-center text-center leading-4"
      style={{ width: `${length * 100}%` }}
    >
      {children}
    </span>
  );
}

export type CellPlace = { court: CourtCells; minute: number } | null;

/**
 * `places` are the visual rows: which court and time sit where. Returns the cells in the same
 * shape.
 */
export function buildCells({
  places,
  selection,
  cellClassName,
  onPick,
}: {
  places: CellPlace[][];
  selection: Selection | null;
  /** Height of a cell in this layout */
  cellClassName: string;
  onPick: (court: CourtCells, minute: number) => void;
}): (GridCell | null)[][] {
  const rows = places.map((row) =>
    row.map((place) => {
      const slot = place?.court.cells.find((cell) => cell.startMinute === place.minute);
      if (!place || !slot) return null;
      const selected = isInSelection(selection, place.court.id, place.minute);
      return { ...place, slot, selected, kind: selected ? ('SELECTED' as const) : slot.state };
    }),
  );
  const runs = rows.map((row) => runsOf(row.map((item) => item?.kind ?? null)));
  // A selection can wrap over several rows: its times are written once, where there is most room
  const selectedRuns = runs.flat().filter((run) => run.kind === 'SELECTED');
  const labelled = selectedRuns.reduce<Run | undefined>(
    (best, run) => (best && best.length >= run.length ? best : run),
    undefined,
  );

  return rows.map((row, rowIndex) =>
    row.map((item, index) => {
      if (!item) return null;
      const { court, minute, slot, selected } = item;
      const run = runs[rowIndex]!.find((r) => index >= r.first && index < r.first + r.length)!;
      const isRunStart = run.first === index;
      const isRunEnd = run.first + run.length - 1 === index;
      const cheapest = cheapestPrice(court.cells);
      const isPeak = slot.price !== null && cheapest !== null && slot.price > cheapest;
      const showsPrice = slot.state === 'AVAILABLE';

      let content: React.ReactNode = null;
      if (selected) {
        content = isRunStart && (
          <RunLabel length={run.length}>
            <span className="flex items-center gap-0.5 font-semibold whitespace-nowrap">
              {run === labelled &&
                formatTimeRangeOfDay(selection!.startMinute, selection!.endMinute)}
              <Check aria-hidden="true" className="size-4" strokeWidth={2} />
            </span>
          </RunLabel>
        );
      } else if (showsPrice) {
        content = (
          <>
            {isPeak && <TrendingUp aria-hidden="true" className="absolute top-1 right-1 size-3" />}
            {formatShortMoney(slot.price!)}
          </>
        );
      } else if (isRunStart) {
        content = (
          <RunLabel length={run.length}>
            {/* Its own background, so neither stripes nor grid lines run through the words */}
            <span
              className={cn(
                'px-0.5',
                ['BOOKED', 'HELD', 'YOURS'].includes(slot.state) ? 'bg-court-cover' : 'bg-ground',
                slot.state === 'BOOKED' && 'text-ink',
              )}
            >
              {STATE_TEXT[slot.state as Exclude<CellState, 'AVAILABLE'>]}
            </span>
          </RunLabel>
        );
      }

      const price =
        slot.price !== null && (showsPrice || selected)
          ? `, ${formatMoney(slot.price).replace('đ', ' đồng')}`
          : '';
      return {
        key: `${court.id}:${minute}`,
        label: `${court.name}, ${formatMinute(minute)} đến ${formatMinute(minute + SLOT_MINUTES)}, ${
          selected ? 'đang chọn' : SPOKEN[slot.state]
        }${selected && isRunStart && run === labelled ? ` ${formatTimeRangeOfDay(selection!.startMinute, selection!.endMinute)}` : ''}${price}${isPeak && price ? ', giá cao điểm' : ''}`,
        content,
        selected,
        disabled: slot.state !== 'AVAILABLE',
        className: cn(
          cellClassName,
          selected ? SELECTED_CLASS : stateClassName(slot.state, court.sport),
          // A side gets a line where the block ends: the neighbour there is something else
          OUTLINED.includes(run.kind) && [
            rows[rowIndex - 1]?.[index]?.kind !== run.kind && 'border-t-2',
            rows[rowIndex + 1]?.[index]?.kind !== run.kind && 'border-b-2',
            isRunStart && 'border-l-2',
            isRunEnd && 'border-r-2',
          ],
        ),
        onActivate: () => onPick(court, minute),
      };
    }),
  );
}
