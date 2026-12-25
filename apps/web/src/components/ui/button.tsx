import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

// Every size is at least 44px tall, the minimum touch target (spec 12.8).
// The focus ring comes from the global `:focus-visible` rule in globals.css.
const variants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg border border-transparent text-center text-base font-medium transition-colors select-none motion-reduce:transition-none data-disabled:cursor-not-allowed data-disabled:opacity-70 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground not-data-disabled:hover:bg-primary-hover',
        outline: 'border-border bg-card text-foreground not-data-disabled:hover:bg-accent',
        ghost: 'text-foreground not-data-disabled:hover:bg-accent aria-expanded:bg-accent',
        destructive:
          'bg-destructive text-destructive-foreground not-data-disabled:hover:bg-destructive-hover',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'min-h-11 px-4 py-2',
        // Never squeezed below the 44px touch target by its row
        icon: 'size-11 shrink-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

/**
 * Classes for a link that looks like a button. `cn` lets a class in `className` replace the
 * default one, such as `px-2` over `px-4`: plain joining would keep both.
 */
const buttonVariants = (props?: Parameters<typeof variants>[0]) => cn(variants(props));

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof variants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  );
}

export { Button, buttonVariants };
