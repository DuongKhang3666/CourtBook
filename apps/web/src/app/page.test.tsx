// The home page shows tomorrow once nothing is free today. The date box must then say the same
// day, so the whole page is rendered here as the server does, with a stand-in for the API.
import { prerender } from 'react-dom/static';
import { todayInVietnam, addDays } from '@/lib/format';
import HomePage from './page';

let freeToday = 0;

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('next/server', () => ({ connection: () => Promise.resolve() }));
jest.mock('@/lib/venues/server-api', () => ({
  getDistricts: () => Promise.resolve({ items: [] }),
  getVenues: ({ date }: { date: string }) =>
    Promise.resolve({
      items: [],
      total: date === jest.requireActual('@/lib/format').todayInVietnam() ? freeToday : 3,
    }),
  load: (request: Promise<unknown>) => request.then((data) => ({ data })),
}));

async function render() {
  const { prelude } = await prerender(await HomePage());
  const html = await new Response(prelude).text();
  // Comments that React puts between two pieces of text
  return html.replaceAll('<!-- -->', '');
}

/** The value of the date box as the server sends it. */
const chosenDay = (html: string) => {
  const select = html.match(/<select[^>]*name="date"[^>]*>(.*?)<\/select>/s)![1]!;
  return select.match(/<option value="([^"]*)" selected=""/)?.[1];
};

it.each([
  ['today', 2, 0, 'hôm nay'],
  ['tomorrow', 0, 1, 'ngày mai'],
])('with room %s, the date box and the list name the same day', async (_n, total, ahead, word) => {
  freeToday = total;
  const html = await render();
  expect(html).toContain(`Còn giờ trống ${word}`);
  // The boundary that streams the answer comes after its placeholder: the last box is the one seen
  const boxes = html.match(/<select[^>]*name="date".*?<\/select>/gs)!;
  expect(chosenDay(boxes.at(-1)!)).toBe(addDays(todayInVietnam(), ahead));
});
