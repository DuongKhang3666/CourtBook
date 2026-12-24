import type { UserRole } from '@courtbook/shared';

export type NavItem = {
  href: string;
  label: string;
  /** Left out: shown to everyone, guests included */
  roles?: readonly UserRole[];
};

// One entry per page that exists, so the header never has a dead link. For example:
//   { href: '/me/bookings', label: 'Đơn của tôi', roles: ['CUSTOMER'] }
const NAV_ITEMS: NavItem[] = [];

export function navItemsFor(role: UserRole | null) {
  return NAV_ITEMS.filter((item) => !item.roles || (role !== null && item.roles.includes(role)));
}

export const ROLE_LABELS: Record<UserRole, string> = {
  CUSTOMER: 'Khách đặt sân',
  OWNER: 'Chủ sân',
  ADMIN: 'Quản trị viên',
};
