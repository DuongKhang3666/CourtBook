// The filter and page of /admin/refunds live in the address
import type { RefundStatus } from '@courtbook/shared';

export const REFUND_TABS = [
  { slug: 'pending', status: 'REFUND_PENDING', label: 'Chờ hoàn' },
  { slug: 'done', status: 'REFUNDED', label: 'Đã hoàn' },
  { slug: 'all', status: undefined, label: 'Tất cả' },
] as const satisfies readonly { slug: string; status?: RefundStatus; label: string }[];

export type RefundTab = (typeof REFUND_TABS)[number]['slug'];

export function parseRefunds(params: { get(name: string): string | null }) {
  const tab = REFUND_TABS.find((item) => item.slug === params.get('status'));
  const page = Number(params.get('page'));
  return {
    tab: tab?.slug ?? ('pending' as RefundTab),
    page: Number.isInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1,
  };
}

export function refundsHref(tab: RefundTab, page = 1) {
  const query = new URLSearchParams({
    ...(tab !== 'pending' && { status: tab }),
    ...(page > 1 && { page: String(page) }),
  }).toString();
  return `/admin/refunds${query && `?${query}`}`;
}
