import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Locked while sending, so a second click or Enter cannot submit twice. */
export function SubmitButton({
  pending,
  pendingLabel,
  children,
}: {
  pending: boolean;
  pendingLabel: string;
  children: React.ReactNode;
}) {
  return (
    // Stays focusable while disabled, so keyboard users do not lose their place
    <Button
      type="submit"
      disabled={pending}
      focusableWhenDisabled
      // Not faded like other disabled buttons: the label says what is happening and must be readable
      className="w-full data-disabled:bg-primary-hover data-disabled:opacity-100"
    >
      {pending && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
      {pending ? pendingLabel : children}
    </Button>
  );
}
