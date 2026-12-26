import { cn } from "@/lib/utils";

/** A filter that is on or off. */
export const filterButton = (on: boolean) =>
  cn(
    "inline-flex h-8 items-center gap-2 rounded-(--radius-control) border px-3 text-sm transition-colors duration-(--duration-hover)",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
    on
      ? "border-accent bg-accent-subtle text-accent-emphasis"
      : "border-border-strong text-muted-foreground hover:border-foreground hover:text-foreground",
  );

/**
 * One button per status that some record has, with how many. Nothing selected means everything.
 *
 * `counts` is null until the list has loaded, and stays null when it failed: then there is
 * nothing to filter, and a zero would be a claim about records nobody has read.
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

  // A selected status stays even at zero, so it can be switched off again.
  return counts && statuses.filter((s) => counts.get(s) || active.has(s)).map((s) => (
    <button key={s} type="button" onClick={() => toggle(s)} aria-pressed={active.has(s)} className={filterButton(active.has(s))}>
      <span className={cn("size-2 rounded-full", dot[s])} aria-hidden />
      {label[s]}
      <span className="tabular-nums">{counts.get(s) ?? 0}</span>
    </button>
  ));
}
