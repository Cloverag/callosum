import { DOT, type BadgeTone } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** A filter that is on or off. */
export const filterButton = (on: boolean) =>
  cn(
    "inline-flex h-8 items-center max-sm:h-11 gap-2 rounded-(--radius-control) border px-3 text-sm transition-colors duration-(--duration-hover)",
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
export function StatusFilter<S extends string>({ statuses, label, tone, counts, active, onChange }: {
  statuses: readonly S[];
  label: Record<S, string>;
  tone: Record<S, BadgeTone>;
  counts: ReadonlyMap<S, number> | null;
  active: ReadonlySet<S>;
  onChange: (next: Set<S>) => void;
}) {
  function toggle(s: S) {
    const next = new Set(active);
    if (!next.delete(s)) next.add(s);
    onChange(next);
  }

  // A selected status stays even at zero, so it can be switched off again. One alone has nothing to choose between.
  if (!counts) return null;
  const offered = statuses.filter((s) => counts.get(s) || active.has(s));
  return (offered.length > 1 || active.size > 0) && offered.map((s) => (
    <button key={s} type="button" onClick={() => toggle(s)} aria-pressed={active.has(s)} className={filterButton(active.has(s))}>
      <span className={cn("size-2 rounded-full forced-color-adjust-none", DOT[tone[s]])} aria-hidden />
      {label[s]}
      <span className="tabular-nums">{counts.get(s) ?? 0}</span>
    </button>
  ));
}
