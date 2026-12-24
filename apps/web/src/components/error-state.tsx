import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The "something went wrong" state of a screen that loads data (spec 12.6). */
export function ErrorState({
  message,
  onRetry,
  pending = false,
}: {
  message: string;
  onRetry: () => void;
  pending?: boolean;
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p>{message}</p>
      <Button variant="outline" onClick={onRetry} disabled={pending} focusableWhenDisabled>
        <RotateCw
          aria-hidden="true"
          strokeWidth={1.75}
          className={pending ? 'motion-safe:animate-spin' : undefined}
        />
        {pending ? 'Đang thử lại…' : 'Thử lại'}
      </Button>
    </div>
  );
}
