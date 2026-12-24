// The filter, page and opened venue of /admin/venues live in the address
import type { VenueStatus } from '@courtbook/shared';

export const ADMIN_VENUE_TABS = [
  { slug: 'pending', status: 'PENDING_APPROVAL', label: 'Chờ duyệt' },
  { slug: 'active', status: 'ACTIVE', label: 'Đang hoạt động' },
  { slug: 'rejected', status: 'REJECTED', label: 'Bị từ chối' },
  { slug: 'all', status: undefined, label: 'Tất cả' },
] as const satisfies readonly { slug: string; status?: VenueStatus; label: string }[];

export type AdminVenueTab = (typeof ADMIN_VENUE_TABS)[number]['slug'];

export function parseAdminVenues(params: { get(name: string): string | null }) {
  const tab = ADMIN_VENUE_TABS.find((item) => item.slug === params.get('status'));
  const page = Number(params.get('page'));
  return {
    tab: tab?.slug ?? ('pending' as AdminVenueTab),
    page: Number.isInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1,
    venueId: params.get('venue'),
  };
}

export function adminVenuesHref(tab: AdminVenueTab, page = 1, venueId?: string) {
  const query = new URLSearchParams({
    ...(tab !== 'pending' && { status: tab }),
    ...(page > 1 && { page: String(page) }),
    ...(venueId && { venue: venueId }),
  }).toString();
  return `/admin/venues${query && `?${query}`}`;
}
