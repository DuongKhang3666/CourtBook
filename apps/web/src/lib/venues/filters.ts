// The filters of /venues live in the URL, so a search can be shared and Back returns to it.
import { venueListQuerySchema, type Sport } from '@courtbook/shared';
import { bookableDates } from '@/lib/booking/dates';
import { firstValue, type SearchParams } from '@/lib/search-params';
import { SPORT_LABELS } from './sports';

export type VenueFilters = {
  q?: string;
  district?: string;
  sport?: Sport;
  date?: string;
  page: number;
};

/**
 * Reads the filters with the same rules as the API, one field at a time: a broken value is left
 * out instead of turning the whole page into an error.
 */
export function parseVenueFilters(params: SearchParams, today: string) {
  const read = <Key extends keyof typeof venueListQuerySchema.shape>(key: Key) =>
    venueListQuerySchema.shape[key].safeParse(firstValue(params[key])).data;

  const date = read('date') as string | undefined;
  const bookable = date !== undefined && bookableDates(today).includes(date);
  const filters: VenueFilters = {
    q: (read('q') as string | undefined) || undefined,
    district: (read('district') as string | undefined) || undefined,
    sport: read('sport') as Sport | undefined,
    date: bookable ? date : undefined,
    page: (read('page') as number | undefined) ?? 1,
  };
  // An old shared link: the page says why the date is gone
  return { filters, dateIgnored: date !== undefined && !bookable };
}

/** A clean URL: empty filters and page 1 are left out. */
export function venuesHref({ q, district, sport, date, page }: Partial<VenueFilters> = {}) {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (sport) query.set('sport', sport);
  if (district) query.set('district', district);
  if (date) query.set('date', date);
  if (page && page > 1) query.set('page', String(page));
  return query.size > 0 ? `/venues?${query}` : '/venues';
}

export const hasFilters = ({ q, district, sport, date }: VenueFilters) =>
  Boolean(q || district || sport || date);

/** For the page title: "Sân cầu lông tại Quận 1" */
export function venuesTitle({ sport, district }: VenueFilters) {
  const what = sport ? `Sân ${SPORT_LABELS[sport].toLowerCase()}` : 'Sân cầu lông và pickleball';
  return district ? `${what} tại ${district}` : what;
}

/**
 * The filter knows districts by name only, so two cities can answer to one. Says so when the
 * venues on screen show it.
 */
export function sharedDistrictNote(district: string | undefined, venues: { city: string }[]) {
  const cities = [...new Set(venues.map((venue) => venue.city))].sort((a, b) =>
    a.localeCompare(b, 'vi'),
  );
  if (!district || cities.length < 2) return null;
  return `Có ${district} ở nhiều thành phố (${cities.join(', ')}). Xem thành phố ghi trên từng cơ sở.`;
}
