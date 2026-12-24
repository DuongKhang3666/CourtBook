import type { VenueStatus } from '@courtbook/shared';
import { cn } from 'cn';
import { Ban, CircleCheck, CircleSlash, Clock, type LucideIcon } from 'lucide-react';
import { VENUE_STATUS_LABELS } from '@/lib/venues/status';

// The words carry the meaning, the icon and color only help to find it
const LOOKS: Record<VenueStatus, { icon: LucideIcon; className: string }> = {
  PENDING_APPROVAL: { icon: Clock, className: 'border-warning text-warning' },
  ACTIVE: { icon: CircleCheck, className: 'border-court-badminton text-court-badminton' },
  REJECTED: { icon: Ban, className: 'border-destructive text-destructive' },
  SUSPENDED: { icon: CircleSlash, className: 'border-border text-muted-foreground' },
};

export function VenueStatusBadge({ status }: { status: VenueStatus }) {
  const { icon: Icon, className } = LOOKS[status];
  return (
    <span
      className={cn(
        'type-caption inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-medium whitespace-nowrap',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {VENUE_STATUS_LABELS[status]}
    </span>
  );
}
