import { sportSchema, type Sport } from '@courtbook/shared';
import { cn } from 'cn';
import { TrendingUp } from 'lucide-react';
import type { CellState } from '@/lib/booking/grid-slots';
import { SPORT_LABELS } from '@/lib/venues/sports';
import { SELECTED_CLASS, STATE_TEXT, stateClassName } from './court-cells';

// The states shown by a pattern. The others say what they are in the cell itself
const PATTERNED_STATES = ['BOOKED', 'HELD'] as const;

/** What the colors and patterns mean. Only the states that the grid shows right now. */
export function GridLegend({
  sports,
  states,
  hasPeak,
  priceNote = true,
}: {
  sports: Sport[];
  states: Set<CellState>;
  hasPeak: boolean;
  /** Left out where the price of a cell is explained elsewhere */
  priceNote?: boolean;
}) {
  const items = [
    ...sportSchema.options
      .filter((sport) => sports.includes(sport))
      .map((sport) => ({
        label: sports.length > 1 ? `Trống (${SPORT_LABELS[sport].toLowerCase()})` : 'Trống',
        className: stateClassName('AVAILABLE', sport),
      })),
    { label: 'Đang chọn', className: cn(SELECTED_CLASS, 'border-2') },
    ...PATTERNED_STATES.filter((state) => states.has(state)).map((state) => ({
      label: STATE_TEXT[state],
      className: cn(stateClassName(state, 'BADMINTON'), state === 'HELD' && 'border-2'),
    })),
  ];

  return (
    <div className="type-caption flex flex-col gap-1">
      {priceNote && <p>Giá trong ô là giá mỗi 30 phút.</p>}
      <ul aria-label="Chú giải" className="flex flex-wrap gap-x-4 gap-y-1">
        {items.map(({ label, className }) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('size-4', className)} />
            {label}
          </li>
        ))}
        {hasPeak && (
          <li className="flex items-center gap-1.5">
            <TrendingUp aria-hidden="true" className="size-4" />
            Giờ giá cao
          </li>
        )}
      </ul>
    </div>
  );
}
