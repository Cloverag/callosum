import { cn } from "@/lib/utils";

/** Without this, a founder would take a made-up company's figures for theirs. */
export function SampleNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Sample data from a made-up company, not from your workspace.
    </p>
  );
}
