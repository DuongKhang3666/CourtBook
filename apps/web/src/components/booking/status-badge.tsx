import type { BookingStatus } from '@courtbook/shared';
import { cn } from 'cn';
import {
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  TimerOff,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { STATUS_LABELS } from '@/lib/booking/status';

// The words carry the meaning, the icon and color only help to find it
const LOOKS: Record<BookingStatus, { icon: LucideIcon; className: string }> = {
  PENDING_PAYMENT: { icon: Clock, className: 'border-warning text-warning' },
  CONFIRMED: { icon: CircleCheck, className: 'border-court-badminton text-court-badminton' },
  COMPLETED: { icon: CircleDashed, className: 'border-border text-foreground' },
  NO_SHOW: { icon: UserX, className: 'border-destructive text-destructive' },
  CANCELLED: { icon: Ban, className: 'border-border text-muted-foreground' },
  EXPIRED: { icon: TimerOff, className: 'border-border text-muted-foreground' },
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  const { icon: Icon, className } = LOOKS[status];
  return (
    <span
      className={cn(
        'type-caption inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-medium whitespace-nowrap',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {STATUS_LABELS[status]}
    </span>
  );
}
