import type { VenueStatus } from '@courtbook/shared';

export const VENUE_STATUS_LABELS: Record<VenueStatus, string> = {
  PENDING_APPROVAL: 'Chờ duyệt',
  ACTIVE: 'Đang hoạt động',
  REJECTED: 'Bị từ chối',
  // In the database, but nothing in the app sets it
  SUSPENDED: 'Tạm ngưng',
};
