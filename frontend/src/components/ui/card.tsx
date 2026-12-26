import * as React from "react";
import { cn } from "@/lib/utils";

/** A sheet on the desk. Never put one inside another: separate with space or a hairline. */
export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-(--radius-card) border border-border bg-surface-raised", className)} {...props} />;
}
