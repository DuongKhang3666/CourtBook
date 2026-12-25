import type { UserRole } from '@courtbook/shared';
import {
  Banknote,
  CalendarCheck,
  CalendarDays,
  ChartColumn,
  Search,
  ShieldCheck,
  Store,
  type LucideIcon,
} from 'lucide-react';

export type NavItem = {
  href: string;
  label: string;
  /** Shown instead of the label on a phone, where the header has little room */
  icon?: LucideIcon;
  /** Left out: shown to everyone, guests included */
  roles?: readonly UserRole[];
};

// One entry per page that exists, so the header never has a dead link
const NAV_ITEMS: NavItem[] = [
  { href: '/venues', label: 'Tìm sân', icon: Search },
  { href: '/me/bookings', label: 'Đơn của tôi', icon: CalendarCheck, roles: ['CUSTOMER'] },
  { href: '/owner/calendar', label: 'Lịch', icon: CalendarDays, roles: ['OWNER'] },
  { href: '/owner/venues', label: 'Cơ sở của tôi', icon: Store, roles: ['OWNER'] },
  { href: '/owner/reports', label: 'Báo cáo', icon: ChartColumn, roles: ['OWNER'] },
  { href: '/admin/venues', label: 'Duyệt cơ sở', icon: ShieldCheck, roles: ['ADMIN'] },
  { href: '/admin/refunds', label: 'Hoàn tiền', icon: Banknote, roles: ['ADMIN'] },
];

export function navItemsFor(role: UserRole | null) {
  return NAV_ITEMS.filter((item) => !item.roles || (role !== null && item.roles.includes(role)));
}

export const ROLE_LABELS: Record<UserRole, string> = {
  CUSTOMER: 'Khách đặt sân',
  OWNER: 'Chủ sân',
  ADMIN: 'Quản trị viên',
};
