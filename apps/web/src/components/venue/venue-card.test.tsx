import { venueCardSchema, type Sport } from '@courtbook/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { VenueCard } from './venue-card';

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

/** The free-time links of a card whose slots are one per given sport, from 18:00. */
function slotLinks(sports: Sport[], slotSports: Sport[]) {
  const venue = venueCardSchema.parse({
    id: id(0),
    slug: 'san-thu',
    name: 'Sân Thử',
    district: 'Quận 7',
    city: 'TP. Hồ Chí Minh',
    coverImageUrl: null,
    sports,
    priceFrom: 80_000,
    nextSlots: slotSports.map((sport, index) => ({
      courtId: id(index + 1),
      sport,
      startMinute: 1080 + index * 30,
    })),
  });
  const html = renderToStaticMarkup(<VenueCard venue={venue} date="2026-12-26" />);
  return [...html.matchAll(/<a [^>]*aria-label[^>]*>.*?<\/a>/g)].map(([link]) => ({
    label: /aria-label="([^"]*)"/.exec(link)![1],
    className: /class="([^"]*)"/.exec(link)![1],
    // Nothing is put between elements: two words that touch are read as one
    text: link.replace(/<[^>]+>/g, '').trim(),
  }));
}

it('colors each free time by its own sport and names it where a venue has two', () => {
  const [badminton, pickleball] = slotLinks(
    ['BADMINTON', 'PICKLEBALL'],
    ['BADMINTON', 'PICKLEBALL'],
  );

  expect(badminton!.className).toContain('bg-court-badminton');
  expect(pickleball!.className).toContain('bg-court-pickleball');
  // Not by color alone
  expect(badminton!.text).toMatch(/^18:00\s+Cầu lông$/);
  expect(pickleball!.text).toMatch(/^18:30\s+Pickleball$/);
  // The date is written with a no-break space
  expect(badminton!.label!.replace(/\s/g, ' ')).toBe('18:00, Cầu lông, T7 26/12, Sân Thử');
  expect(pickleball!.label).toContain('18:30, Pickleball, ');
});

it('does not repeat the sport on the times of a one-sport venue', () => {
  const [slot] = slotLinks(['PICKLEBALL'], ['PICKLEBALL']);

  expect(slot!.className).toContain('bg-court-pickleball');
  expect(slot!.text).toBe('18:00');
  expect(slot!.label).not.toContain('Pickleball');
});
