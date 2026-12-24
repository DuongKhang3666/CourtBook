// The tab and page of "my bookings" live in the URL: /me/bookings?tab=played&page=2
import type { BookingTab } from '@courtbook/shared';
import { firstValue, type SearchParams } from '@/lib/search-params';

export const MY_BOOKING_TABS: { tab: BookingTab; slug: string; label: string }[] = [
  { tab: 'UPCOMING', slug: 'upcoming', label: 'Sắp tới' },
  { tab: 'PLAYED', slug: 'played', label: 'Đã chơi' },
  { tab: 'CANCELLED', slug: 'cancelled', label: 'Đã hủy' },
];

/** Anything unknown shows the first tab and the first page. */
export function parseMyBookings(params: SearchParams) {
  const slug = firstValue(params.tab);
  const page = Number(firstValue(params.page));
  return {
    tab: MY_BOOKING_TABS.find((item) => item.slug === slug)?.tab ?? ('UPCOMING' as const),
    // The API accepts at most 7 digits
    page: Number.isInteger(page) && page > 0 && page < 10_000_000 ? page : 1,
  };
}

export function myBookingsHref(tab: BookingTab, page = 1) {
  const { slug } = MY_BOOKING_TABS.find((item) => item.tab === tab)!;
  const query = [tab !== 'UPCOMING' && `tab=${slug}`, page > 1 && `page=${page}`]
    .filter(Boolean)
    .join('&');
  return `/me/bookings${query && `?${query}`}`;
}
