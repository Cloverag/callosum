"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { provenanceOf } from "@/lib/provenance";
import type { GraphView } from "@/lib/graph";

/**
 * How the memory was built, one source document at a time.
 *
 * This is a LENS, not a list: selecting a document highlights exactly what it
 * contributed in the canvas above and dims the rest, so "where did this come
 * from" is answered by looking rather than by reading a filename. Decisions are
 * separately clickable and jump straight to that node's evidence.
 *
 * The bar is contribution, on one shared scale across all rows, so a reader can
 * compare documents at a glance.
 */
export function ProvenanceTimeline({
  view,
  activeDocument,
  onSelectDocument,
  onSelectNode,
}: {
  view: GraphView;
  activeDocument: string | null;
  onSelectDocument: (document: string | null) => void;
  onSelectNode: (id: string) => void;
}) {
  const entries = useMemo(() => provenanceOf(view), [view]);
  const maxContribution = Math.max(...entries.map((e) => e.entities + e.relationships), 1);

  return (
    <section aria-labelledby="provenance-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="provenance-heading" className="text-sm font-semibold text-foreground">
          Provenance
        </h2>
        {activeDocument ? (
          <button
            type="button"
            onClick={() => onSelectDocument(null)}
            className="rounded-[6px] text-xs text-accent-emphasis underline decoration-dotted underline-offset-4 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            Clear filter
          </button>
        ) : (
          <p className="text-xs text-subtle-foreground">
            Select a document to see what it contributed
          </p>
        )}
      </div>

      <ol className="flex flex-col">
        {entries.map((entry, i) => {
          const active = activeDocument === entry.documentId;
          const total = entry.entities + entry.relationships;

          return (
            <li key={entry.documentId} className="relative flex gap-3">
              {/* Timeline rule. The last item stops the line so it reads as an
                  end, not a truncation. */}
              <div className="flex flex-col items-center pt-4">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full ring-2 ring-surface-raised",
                    active ? "bg-accent" : "bg-border-strong"
                  )}
                  aria-hidden
                />
                {i < entries.length - 1 && (
                  <span className="w-px flex-1 bg-border" aria-hidden />
                )}
              </div>

              <div
                className={cn(
                  "mb-1 min-w-0 flex-1 rounded-(--radius-control) border px-3.5 py-3 transition-colors",
                  active
                    ? "border-accent-border bg-accent-subtle"
                    : "border-transparent hover:border-border hover:bg-surface-alt"
                )}
              >
              <button
                type="button"
                onClick={() => onSelectDocument(active ? null : entry.documentId)}
                aria-pressed={active}
                className="block w-full rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="text-sm font-medium text-foreground">{entry.label}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    +{entry.entities} entities · +{entry.relationships} relationships
                  </span>
                </div>

                {/* Contribution, one shared scale across every row.

                    Emphasis moves within the memory ramp rather than switching
                    to action blue: this bar is the value-bearing mark, and the
                    row already reads as active from its border, its wash and
                    its dot. Solid tokens rather than an `opacity: 0.5`
                    recession, which measured ~1.9:1 against the track — below
                    the 3:1 floor for a non-text mark — and whose ordering
                    inverted under the dark theme's reversed elevation. */}
                <div
                  className="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface-sunken"
                  role="img"
                  aria-label={`Contributed ${total} records of ${maxContribution} at most`}
                >
                  <div
                    className={cn(
                      "h-full rounded-full",
                      active ? "bg-memory-emphasis" : "bg-memory-soft"
                    )}
                    style={{ width: `${(total / maxContribution) * 100}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle-foreground">
                  {entry.types.map((t, n) => (
                    <span key={t.type}>
                      {n > 0 && "· "}
                      {t.count} {t.label}
                      {t.count > 1 && !t.label.endsWith("s") ? "s" : ""}
                    </span>
                  ))}
                </div>

              </button>

                {/* Beside the document's button, not inside it: a button cannot hold another. */}
                {entry.decisions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {entry.decisions.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => onSelectNode(d.id)}
                        className="cursor-pointer rounded-full border border-memory-emphasis/35 bg-memory-subtle px-2 py-0.5 text-xs font-medium text-memory-emphasis hover:border-memory-emphasis/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {view.withheldNodes + view.withheldEdges > 0 && (
        <p className="text-xs text-subtle-foreground">
          This list covers only what you can read. See the withheld count above.
        </p>
      )}

      <div className="flex items-center gap-2 pt-1">
        <Badge tone="neutral">{entries.length} sources</Badge>
        <span className="text-xs text-subtle-foreground">
          in the order they were ingested
        </span>
      </div>
    </section>
  );
}
