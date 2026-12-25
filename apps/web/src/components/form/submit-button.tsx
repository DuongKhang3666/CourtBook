import { cn } from 'cn';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Locked while sending, so a second click or Enter cannot submit twice. */
export function SubmitButton({
  pending,
  pendingLabel,
  disabled = false,
  children,
}: {
  pending: boolean;
  pendingLabel: string;
  /** Nothing can be sent yet, for another reason than sending */
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    // Stays focusable while disabled, so keyboard users do not lose their place
    <Button
      type="submit"
      disabled={pending || disabled}
      focusableWhenDisabled
      // While sending it is not faded like other disabled buttons: the label says what is happening
      // and must be readable
      className={cn(
        'w-full',
        pending && 'data-disabled:bg-primary-hover data-disabled:opacity-100',
      )}
    >
      {pending && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
      {pending ? pendingLabel : children}
    </Button>
  );
}
