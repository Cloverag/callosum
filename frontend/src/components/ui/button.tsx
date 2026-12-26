"use client";

import * as React from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Meridian's button, on Base UI's Button primitive.
 *
 * The variant NAMES are Meridian's, not shadcn's, and deliberately so: this is
 * the design system, and `primary | secondary | ghost | danger` is the
 * vocabulary DESIGN.md §5 uses and that 45 call sites already pass. shadcn's
 * `default | outline | destructive` would say the same thing in a language the
 * brief does not speak.
 *
 * What the primitive buys over a bare `<button>`: `render` polymorphism (a
 * button that needs to be a link stops being a div with a click handler), and
 * Base UI's disabled handling, which keeps a disabled control focusable so it
 * can still be discovered by a screen reader.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-(--radius-control) font-medium whitespace-nowrap select-none " +
    "transition-[color,background-color,border-color,box-shadow] duration-(--duration-hover) ease-out " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface " +
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 " +
    // Icons size themselves unless a call site says otherwise.
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The pen: one per view.
        primary: "bg-accent text-accent-foreground hover:bg-accent-hover active:translate-y-px",
        secondary:
          "bg-surface-raised text-foreground border border-border-strong hover:border-foreground",
        ghost: "bg-transparent text-muted-foreground hover:text-foreground hover:bg-surface-sunken",
        danger: "bg-danger text-danger-foreground hover:bg-danger-emphasis active:translate-y-px",
      },
      size: {
        sm: "h-8 px-3 text-sm max-sm:h-11 max-sm:px-4",
        md: "h-10 px-4 text-sm max-sm:h-11",
      },
    },
    // Tighter on a phone, so a row of them stays one row.
    compoundVariants: [{ variant: "ghost", size: "sm", class: "max-sm:px-2" }],
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends Omit<React.ComponentProps<typeof ButtonPrimitive>, "className">,
    VariantProps<typeof buttonVariants> {
  className?: string;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", loading = false, disabled, children, ...props }, ref) => (
    <ButtonPrimitive
      ref={ref}
      data-slot="button"
      data-variant={variant}
      disabled={disabled || loading}
      // A button that works keeps the focus, so whoever pressed it is still there when it fails.
      focusableWhenDisabled={loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </ButtonPrimitive>
  )
);
Button.displayName = "Button";

export { buttonVariants };
