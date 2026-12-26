import { cn } from "@/lib/utils";

/**
 * One chip per status, with how many records have it. Nothing selected means everything.
 *
 * `counts` is null until the list has loaded, and stays null when it failed: a zero then
 * would be a claim about records nobody has read.
 */
export function StatusFilter<S extends string>({ statuses, label, dot, counts, active, onChange }: {
  statuses: readonly S[];
  label: Record<S, string>;
  dot: Record<S, string>;
  counts: ReadonlyMap<S, number> | null;
  active: ReadonlySet<S>;
  onChange: (next: Set<S>) => void;
}) {
  function toggle(s: S) {
    const next = new Set(active);
    if (!next.delete(s)) next.add(s);
    onChange(next);
  }

  return statuses.map((s) => (
    <button
      key={s}
      type="button"
      onClick={() => toggle(s)}
      aria-pressed={active.has(s)}
      disabled={!counts?.get(s)}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition-colors duration-(--duration-hover)",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
        "disabled:cursor-not-allowed disabled:opacity-40",
        active.has(s)
          ? "border-accent-border bg-accent-subtle text-accent-emphasis"
          : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
      )}
    >
      <span className={cn("size-1.5 rounded-full", dot[s])} aria-hidden />
      {label[s]}
      {counts && <span className="tabular-nums">{counts.get(s) ?? 0}</span>}
    </button>
  ));
}
