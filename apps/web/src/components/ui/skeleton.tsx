import { cn } from 'cn';

// Placeholder while data loads. Give it the size of the real content to avoid layout shift.
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('animate-pulse rounded-lg bg-accent motion-reduce:animate-none', className)}
      {...props}
    />
  );
}

export { Skeleton };
