"use client";

import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/lib/utils";

export interface InputProps extends Omit<React.ComponentProps<typeof InputPrimitive>, "className"> {
  /** Optional leading icon (e.g. a lucide <Search />). Sized and positioned automatically. */
  icon?: React.ReactNode;
  error?: boolean;
  className?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, icon, error = false, "aria-invalid": ariaInvalid, ...props }, ref) => {
    const field = (
      <InputPrimitive
        ref={ref}
        data-slot="input"
        aria-invalid={error || ariaInvalid || undefined}
        className={cn(
          "h-10 w-full rounded-(--radius-control) border bg-surface-raised text-sm text-foreground",
          "placeholder:text-muted-foreground transition-colors duration-(--duration-hover)",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
          "disabled:pointer-events-none disabled:opacity-50",
          icon ? "pl-9 pr-3" : "px-3",
          error
            ? "border-danger focus-visible:border-danger focus-visible:ring-danger"
            : "border-border-strong focus-visible:border-accent",
          className
        )}
        {...props}
      />
    );

    if (!icon) return field;

    return (
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-3 flex text-muted-foreground [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        {field}
      </div>
    );
  }
);
Input.displayName = "Input";
