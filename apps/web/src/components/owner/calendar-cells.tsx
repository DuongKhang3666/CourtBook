// What the owner's grid shows in each half hour: who has the court and where the booking came
// from, always as an icon with words (spec 12.5).
import { SLOT_MINUTES, type BookingSource, type Sport } from '@courtbook/shared';
import { cn } from 'cn';
import { Globe, Lock, Store, type LucideIcon } from 'lucide-react';
import { SELECTED_CLASS, stateClassName } from '@/components/booking/court-cells';
import type { GridCell } from '@/components/booking/slot-grid';
import { STATUS_LABELS } from '@/lib/booking/status';
import { formatDateFromToday, formatMinute, formatTimeRangeOfDay } from '@/lib/format';
import type { OwnerCell, PlacedBooking } from '@/lib/owner/calendar';
import { SPORT_BACKGROUNDS, SPORT_BORDERS } from '@/lib/venues/sports';

export const SOURCES: Record<BookingSource, { label: string; icon: LucideIcon }> = {
  ONLINE: { label: 'Online', icon: Globe },
  WALK_IN: { label: 'Tại quầy', icon: Store },
  BLOCK: { label: 'Khóa giờ', icon: Lock },
};

export const FREE_REASONS = {
  past: { short: 'Đã qua', long: 'Giờ này đã qua.' },
  closed: { short: 'Không mở', long: 'Giờ này ngoài giờ mở cửa.' },
  off: { short: 'Đã tắt', long: 'Sân đã tắt hoặc cơ sở không hoạt động, không nhận thêm đơn.' },
  far: { short: 'Quá xa', long: 'Chỉ khóa giờ được trong 90 ngày tới.' },
};

/** Cells that can be taken, and what they are called */
const OPEN = {
  free: { spoken: 'còn trống', written: null },
  started: { spoken: 'đã bắt đầu, còn ghi được đơn tại quầy', written: 'Đã bắt đầu' },
  'block-only': { spoken: 'còn trống, chỉ khóa giờ được', written: 'Chỉ khóa giờ' },
};

export const isOpen = (cell: OwnerCell) =>
  cell.kind === 'free' || cell.kind === 'started' || cell.kind === 'block-only';

/** The status is written only when it says something the calendar does not */
export const statusNote = (booking: PlacedBooking) =>
  booking.status === 'PENDING_PAYMENT'
    ? 'Đang trả tiền'
    : booking.status === 'NO_SHOW'
      ? STATUS_LABELS.NO_SHOW
      : null;

export type OwnerPlace = {
  court: { id: string; name: string; sport: Sport };
  date: string;
  minute: number;
  cell: OwnerCell;
} | null;

function bookingClassName(booking: PlacedBooking) {
  if (booking.source === 'BLOCK') return 'border-ink bg-court-cover bg-hatch text-ink';
  if (booking.status === 'PENDING_PAYMENT') return 'border-dashed border-ink bg-card text-ink';
  if (booking.status === 'NO_SHOW') return 'border-destructive bg-card text-ink';
  if (booking.status === 'COMPLETED') return 'border-ink bg-court-cover text-ink';
  return 'border-ink bg-card text-ink';
}

/**
 * Over a whole run of a row, or at the top of a run of a column. The words bring the ground of
 * their cells with them, so that no line between two cells runs through them.
 */
function runWords(words: string, along: 'row' | 'column', after: number, ground: string) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute left-0 z-10 flex items-center justify-center text-xs whitespace-nowrap',
        along === 'row' ? 'inset-y-0' : 'inset-x-0 top-1',
      )}
      style={along === 'row' ? { width: `${(after + 1) * 100}%` } : undefined}
    >
      <span className={cn('px-0.5', ground)}>{words}</span>
    </span>
  );
}

/**
 * `places` are the visual rows. A booking lies along a row in the day view (`along="row"`) and
 * down a column in the week view, and is drawn as one block with its words at the start.
 */
export function buildOwnerCells({
  places,
  along,
  today,
  selected,
  cellClassName,
  onPick,
}: {
  places: OwnerPlace[][];
  along: 'row' | 'column';
  today: string;
  selected: (place: NonNullable<OwnerPlace>) => boolean;
  cellClassName: string;
  onPick: (place: NonNullable<OwnerPlace>) => void;
}): (GridCell | null)[][] {
  const at = (row: number, column: number) => places[row]?.[column] ?? null;
  const [down, right] = along === 'row' ? [0, 1] : [1, 0];
  /** Cells with the same id are drawn as one run. The chosen time is a run of its own */
  const idOf = (place: OwnerPlace) => {
    if (place?.cell.kind === 'booking') return place.cell.booking.id;
    if (place && selected(place)) return 'chosen';
    return place?.cell.kind ?? null;
  };
  /** How many cells before this one belong to the same thing */
  const behind = (row: number, column: number) => {
    let count = 0;
    while (
      idOf(at(row - down * (count + 1), column - right * (count + 1))) === idOf(at(row, column))
    )
      count++;
    return count;
  };
  const ahead = (row: number, column: number) => {
    let count = 0;
    while (
      idOf(at(row + down * (count + 1), column + right * (count + 1))) === idOf(at(row, column))
    )
      count++;
    return count;
  };

  return places.map((line, rowIndex) =>
    line.map((place, columnIndex) => {
      if (!place) return null;
      const { court, date, minute, cell } = place;
      const before = behind(rowIndex, columnIndex);
      const after = ahead(rowIndex, columnIndex);
      const chosen = selected(place);
      const day = along === 'column' ? `${formatDateFromToday(date, today)}, ` : '';
      let label = `${court.name}, ${day}${formatMinute(minute)} đến ${formatMinute(minute + SLOT_MINUTES)}, `;
      let content: React.ReactNode = null;
      let className: string;

      if (cell.kind === 'booking') {
        const { booking } = cell;
        const { label: source, icon: Icon } = SOURCES[booking.source];
        const name = booking.source === 'BLOCK' ? booking.note : booking.customerName;
        const note = statusNote(booking);
        // Source, name and status as written on the block, then what only the name says
        const words = [
          booking.source === 'BLOCK' ? 'đã khóa giờ' : `đơn ${source.toLowerCase()}`,
          name,
          note?.toLowerCase(),
        ];
        label += `${words.filter(Boolean).join(' ')}, từ ${formatTimeRangeOfDay(booking.startMinute, booking.endMinute)}`;

        // A block of one half hour is narrow: a shorter word and less room around it
        const narrow = along === 'row' && before === 0 && after === 0;
        const sourceLine = (
          <span
            className={cn(
              'flex max-w-full items-center font-semibold',
              narrow ? 'gap-0.5' : 'gap-1',
            )}
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
            <span className="truncate">
              {narrow && booking.source === 'BLOCK' ? 'Khóa' : source}
            </span>
          </span>
        );
        if (along === 'row' && before === 0) {
          // One label over the whole block, cut off at its end
          content = (
            <span
              className={cn(
                'pointer-events-none absolute inset-y-0 left-0 z-10 flex flex-col justify-center overflow-hidden text-left text-xs leading-4',
                narrow ? 'px-px' : 'px-1',
              )}
              style={{ width: `${(after + 1) * 100}%` }}
            >
              {sourceLine} {name && <span className="truncate">{name}</span>}{' '}
              {note && <span className="truncate font-medium">{note}</span>}
            </span>
          );
        } else if (along === 'column' && before < 2) {
          // Cells of the week are low: the source in the first, the name or status in the next
          const second = name || note;
          content = (
            <span className="flex w-full min-w-0 flex-col px-1 text-left text-xs leading-4">
              {before === 0 ? (
                <>
                  {sourceLine} {second && <span className="truncate">{second}</span>}
                </>
              ) : (
                name && note && <span className="truncate font-medium">{note}</span>
              )}
            </span>
          );
        }
        const [start, end] =
          along === 'row' ? ['border-l-2', 'border-r-2'] : ['border-t-2', 'border-b-2'];
        className = cn(
          along === 'row' ? 'border-y-2' : 'border-x-2',
          before === 0 && start,
          after === 0 && end,
          bookingClassName(booking),
          chosen && 'bg-ball',
        );
      } else if (chosen) {
        label += 'đang chọn';
        // One outline around the whole chosen time
        const [start, end] =
          along === 'row' ? ['border-l-2', 'border-r-2'] : ['border-t-2', 'border-b-2'];
        className = cn(
          SELECTED_CLASS,
          along === 'row' ? 'border-y-2' : 'border-x-2',
          before === 0 && start,
          after === 0 && end,
        );
      } else if (cell.kind === 'free' || cell.kind === 'started' || cell.kind === 'block-only') {
        const { spoken, written } = OPEN[cell.kind];
        label += spoken;
        className =
          cell.kind === 'started'
            ? cn('border-2 bg-ground', SPORT_BORDERS[court.sport])
            : stateClassName('AVAILABLE', court.sport);
        // The words are written once over a run, where they fit
        if (written && before === 0 && (along === 'column' || after > 0)) {
          const ground = cell.kind === 'started' ? 'bg-ground' : SPORT_BACKGROUNDS[court.sport];
          content = runWords(written, along, after, ground);
        }
      } else {
        label += FREE_REASONS[cell.kind].short.toLowerCase();
        className = stateClassName('CLOSED', court.sport);
        if (before === 0 && (along === 'row' || cell.kind !== 'past')) {
          content = runWords(FREE_REASONS[cell.kind].short, along, after, 'bg-ground');
        }
      }

      return {
        key: `${court.id}:${date}:${minute}`,
        label,
        content,
        selected: chosen,
        disabled: !isOpen(cell) && cell.kind !== 'booking',
        className: cn(cellClassName, className),
        onActivate: () => onPick(place),
      };
    }),
  );
}
