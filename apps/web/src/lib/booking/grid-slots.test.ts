import { markOwnHolds, type CourtCells } from './grid-slots';

const court = (id: string): CourtCells => ({
  id,
  name: id,
  sport: 'BADMINTON',
  slots: [],
  cells: [
    { startMinute: 1050, state: 'BOOKED', price: 50_000 },
    { startMinute: 1080, state: 'HELD', price: 50_000 },
    { startMinute: 1110, state: 'HELD', price: 50_000 },
    { startMinute: 1140, state: 'HELD', price: 50_000 },
  ],
});

it('tells the hours the visitor holds apart from those held by others', () => {
  const marked = markOwnHolds(
    [court('a'), court('b')],
    [{ courtId: 'a', startMinute: 1080, endMinute: 1140 }],
  );
  expect(marked.map((item) => item.cells.map((cell) => cell.state))).toEqual([
    ['BOOKED', 'YOURS', 'YOURS', 'HELD'],
    ['BOOKED', 'HELD', 'HELD', 'HELD'],
  ]);
});
