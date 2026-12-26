import * as React from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info" | "memory" | "open";

export const DOT: Record<BadgeTone, string> = {
  neutral: "bg-subtle-foreground",
  // Not the pen: that changes with the colours a reader chose, and "In progress" must not turn green.
  accent: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  memory: "bg-memory",
  // A ring: not begun. Filled once it is.
  open: "border-2 border-info",
};

/** A status: a word with a coloured dot. The word carries it; the colour only helps the eye find it. */
export function Badge({ className, tone = "neutral", children, ...props }: React.ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-foreground", className)} {...props}>
      <span className={cn("size-2 shrink-0 rounded-full forced-color-adjust-none", DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}
