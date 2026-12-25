// The words a cell shows must be part of its name (WCAG 2.5.3), so that someone who speaks to the
// computer can say what they see.
import { renderToStaticMarkup } from 'react-dom/server';
import type { CourtCells } from '@/lib/booking/grid-slots';
import { buildCells } from './court-cells';

const court: CourtCells = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Sân 1',
  sport: 'BADMINTON',
  slots: [],
  cells: [1080, 1110, 1140].map((startMinute) => ({
    startMinute,
    state: 'AVAILABLE',
    price: 75_000,
  })),
};

it('names the whole chosen time on the cell that writes it', () => {
  const [row] = buildCells({
    places: [court.cells.map(({ startMinute }) => ({ court, minute: startMinute }))],
    selection: { courtId: court.id, startMinute: 1080, endMinute: 1140 },
    cellClassName: '',
    onPick: () => {},
  });
  const [first, second] = row!;

  const written = renderToStaticMarkup(<>{first!.content}</>).replace(/<[^>]+>/g, '');
  expect(written).toBe('18:00–19:00');
  expect(first!.label).toMatch(/^Sân 1, 18:00 đến 18:30, đang chọn 18:00–19:00, 75\.000 đồng$/);
  expect(second!.label).toBe('Sân 1, 18:30 đến 19:00, đang chọn, 75.000 đồng');
});
