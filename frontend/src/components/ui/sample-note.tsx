import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Marks a surface that shows the built-in sample corpus instead of the reader's own
 * workspace. Memory, the graph and the assistant are not connected yet (#100); without
 * this, a founder would take another company's facts for theirs. Remove it from each
 * surface as that surface goes live.
 */
export function SampleNote({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-xs text-muted-foreground", className)}>
      <FlaskConical className="mt-px size-3.5 shrink-0" aria-hidden />
      Sample data from a made-up company, not from your workspace.
    </p>
  );
}
