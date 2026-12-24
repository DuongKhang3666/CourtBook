// A question that has to be answered before something happens. Base UI keeps focus inside, closes
// on Escape and gives focus back to the button that opened it. Clicking outside does not close it.
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { cn } from 'cn';

const MOTION =
  'transition duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none';

function AlertDialogContent({ className, ...props }: AlertDialog.Popup.Props) {
  return (
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className={cn('fixed inset-0 z-50 bg-foreground/60', MOTION)} />
      <AlertDialog.Popup
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-lg border bg-card p-4 text-card-foreground',
          MOTION,
          className,
        )}
        {...props}
      />
    </AlertDialog.Portal>
  );
}

const AlertDialogRoot = AlertDialog.Root;
const AlertDialogTrigger = AlertDialog.Trigger;
const AlertDialogTitle = AlertDialog.Title;
const AlertDialogDescription = AlertDialog.Description;

export {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogRoot,
  AlertDialogTitle,
  AlertDialogTrigger,
};
