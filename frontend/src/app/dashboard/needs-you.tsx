"use client";

import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { AlarmClock, FileSignature, GitMerge, CalendarClock, FileUp, ChevronRight, Check, ListChecks, UserPlus } from "lucide-react";
import { Card } from "@/components/ui/card";

export type ActionCounts = {
  /**
   * `null` means "not measured", which is not the same as zero and must not render
   * as one. `decisions` and `docs` are null until something counts them: the CP-E
   * audit found both were literals printed as if they had been.
   */
  decisions: number | null;
  /** `null` until measured, like the others; absent when this reader cannot act on them. */
  facts?: number | null;
  requests?: number | null;
  /** Unfinished commitments past their due date. */
  overdue?: number | null;
  conflicts: number;
  meetings: number;
  docs: number | null;
};

// Ordered by urgency — actionability decreases as you move down.
const ROWS: { key: keyof ActionCounts; label: string; href: string; icon: ReactNode }[] = [
  { key: "overdue", label: "Chase overdue commitments", href: "/commitments", icon: <AlarmClock /> },
  { key: "decisions", label: "Approve decisions", href: "/decisions", icon: <FileSignature /> },
  { key: "facts", label: "Approve facts", href: "/facts", icon: <ListChecks /> },
  { key: "requests", label: "Answer access requests", href: "/people", icon: <UserPlus /> },
  { key: "conflicts", label: "Review conflicts", href: "/entity-conflicts", icon: <GitMerge /> },
  { key: "meetings", label: "Prepare meetings", href: "/calendar", icon: <CalendarClock /> },
  { key: "docs", label: "Ingest documents", href: "/documents", icon: <FileUp /> },
];

export function NeedsYou({ counts }: { counts: ActionCounts | null }) {
  const loading = counts === null;
  // Unmeasured rows are excluded from the total rather than counted as zero — a
  // total that silently absorbs a null is a number nobody can reconcile with the
  // rows above it.
  const total = counts
    ? (counts.overdue ?? 0) + (counts.decisions ?? 0) + (counts.facts ?? 0) + (counts.requests ?? 0) + counts.conflicts + counts.meetings + (counts.docs ?? 0)
    : 0;
  const known = counts !== null && ![counts.overdue, counts.decisions, counts.facts, counts.requests].includes(null);

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <div className="border-b border-border px-6 py-4">
        <h2 className="text-sm font-semibold text-foreground">Needs you</h2>
      </div>

      {loading ? (
        <div className="space-y-1 p-2.5">
          {ROWS.map((r) => (
            <div key={r.key} className="flex items-center gap-3 px-3 py-2.5">
              <div className="size-4 rounded bg-surface-sunken" />
              <div className="h-3.5 flex-1 rounded bg-surface-sunken" />
              <div className="size-5 rounded-full bg-surface-sunken" />
            </div>
          ))}
        </div>
      ) : total === 0 && known ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
          <span className="grid size-9 place-items-center rounded-full bg-success-subtle text-success-emphasis">
            <Check className="size-4" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">All clear</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Nothing awaits your review.</p>
        </div>
      ) : (
        <ul className="space-y-0.5 p-2.5">
          {ROWS.map((r, i) => {
            const count = counts[r.key];
            if (count === undefined) return null;
            return (
              <li key={r.key} className="rise-in" style={{ "--rise-index": i } as CSSProperties}>
                <Link
                  href={r.href}
                  className="group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-(--duration-hover) hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
                >
                  <span className="text-muted-foreground group-hover:text-foreground [&_svg]:size-4" aria-hidden>
                    {r.icon}
                  </span>
                  <span className="flex-1 text-sm text-foreground">{r.label}</span>
                  {count === null ? (
                    // Not measured. An em dash says so; a "0" would claim there is
                    // nothing waiting, which is a different and unverified statement.
                    <span
                      className="text-xs tabular-nums text-subtle-foreground"
                      title="Not measured yet"
                    >
                      —
                    </span>
                  ) : count > 0 ? (
                    <span className="rounded-full bg-accent-subtle px-2 py-0.5 text-xs font-medium tabular-nums text-accent-emphasis">
                      {count}
                    </span>
                  ) : (
                    <span className="text-xs tabular-nums text-subtle-foreground">0</span>
                  )}
                  <ChevronRight className="size-4 text-subtle-foreground transition-colors group-hover:text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
