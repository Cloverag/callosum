import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Marks a surface that shows the built-in sample corpus instead of the reader's own
 * workspace. Without this, a founder would take another company's figures for theirs.
 */
export function SampleNote({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-xs text-muted-foreground", className)}>
      <FlaskConical className="mt-px size-3.5 shrink-0" aria-hidden />
      Sample data from a made-up company, not from your workspace.
    </p>
  );
}
