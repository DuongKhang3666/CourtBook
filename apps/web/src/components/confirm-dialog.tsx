'use client';

// "Are you sure?" before something that matters. The safe answer has the focus.
import { useRef } from 'react';
import {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogRoot,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  cancelLabel = 'Thôi',
  destructive = false,
  pending = false,
  initialFocus,
  onConfirm,
  onCancel,
  children,
  fields,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** While true nothing can be pressed and the dialog stays open */
  pending?: boolean;
  /** For a dialog with a field: where to start instead of on the cancel button */
  initialFocus?: React.RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
  /** Inputs of the dialog, outside the text that is read out as its description */
  fields?: React.ReactNode;
}) {
  const cancel = useRef<HTMLButtonElement>(null);

  return (
    <AlertDialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onCancel();
      }}
    >
      <AlertDialogContent initialFocus={initialFocus ?? cancel}>
        <AlertDialogTitle className="type-section-title wrap-anywhere">{title}</AlertDialogTitle>
        <AlertDialogDescription render={<div />} className="flex flex-col gap-2 wrap-anywhere">
          {children}
        </AlertDialogDescription>
        {fields}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={cancel}
            variant="outline"
            disabled={pending}
            focusableWhenDisabled
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            focusableWhenDisabled
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialogRoot>
  );
}
