import { cn } from 'cn';
import { ChevronDown } from 'lucide-react';

// The browser's own <select>, styled like Input: it works without JavaScript and opens the picker
// that phone users know.
function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <div className="relative min-w-0">
      <select
        data-slot="select"
        className={cn(
          'h-11 w-full min-w-0 appearance-none truncate rounded-lg border border-input bg-card pr-9 pl-3 text-base text-foreground',
          className,
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-3 right-2.5 size-5 text-muted-foreground"
        strokeWidth={1.75}
      />
    </div>
  );
}

export { Select };
