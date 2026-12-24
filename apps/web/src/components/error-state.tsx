import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The "something went wrong" state of a screen that loads data (spec 12.6). */
export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p>{message}</p>
      <Button variant="outline" onClick={onRetry}>
        <RotateCw aria-hidden="true" strokeWidth={1.75} />
        Thử lại
      </Button>
    </div>
  );
}
