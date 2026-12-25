// The words on a block of the calendar must be read the same way they are shown (WCAG 2.5.3).
import { ownerBookingSchema } from '@courtbook/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { placeBooking } from '@/lib/owner/calendar';
import { buildOwnerCells } from './calendar-cells';

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

it.each([
  ['row', 'WALK_IN', /^Tại quầy Cô Mai/, 'đơn tại quầy Cô Mai'],
  ['column', 'WALK_IN', /^Tại quầy Cô Mai/, 'đơn tại quầy Cô Mai'],
  ['row', 'BLOCK', /^Khóa giờ Sửa mái/, 'đã khóa giờ Sửa mái'],
] as const)(
  'says the words of a block as written, along a %s: %s',
  (along, source, shown, name) => {
    const booking = placeBooking(
      ownerBookingSchema.parse({
        id: id(1),
        code: 'ABC123',
        courtId: id(2),
        source,
        status: 'CONFIRMED',
        startAt: '2026-12-25T01:00:00.000Z',
        endAt: '2026-12-25T02:00:00.000Z',
        holdExpiresAt: null,
        totalAmount: 100_000,
        depositAmount: 0,
        payAtVenueAmount: 100_000,
        customerName: source === 'BLOCK' ? null : 'Cô Mai',
        customerPhone: null,
        note: source === 'BLOCK' ? 'Sửa mái' : null,
      }),
    );
    const court = { id: id(2), name: 'Sân 1', sport: 'BADMINTON' as const };
    const places = [480, 510].map((minute) => ({
      court,
      date: '2026-12-25',
      minute,
      cell: { kind: 'booking' as const, booking },
    }));
    const cells = buildOwnerCells({
      places: along === 'row' ? [places] : places.map((place) => [place]),
      along,
      today: '2026-12-25',
      selected: () => false,
      cellClassName: '',
      onPick: () => {},
    }).flat();

    const written = renderToStaticMarkup(<>{cells[0]!.content}</>).replace(/<[^>]+>/g, '');
    expect(written).toMatch(shown);
    expect(cells[0]!.label).toContain(name);
  },
);
