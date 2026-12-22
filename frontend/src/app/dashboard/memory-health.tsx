"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Gauge } from "@/components/ui/gauge";
import { Sparkline } from "@/components/ui/sparkline";
import { StatBar, type StatSegment } from "@/components/ui/stat-bar";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/vendor/tooltip";
import { FieldValue, fieldHint, NOT_MEASURED } from "@/components/ui/field-value";
import { fromNullable } from "@/lib/field-state";
import type { MemoryHealth as MemoryHealthData } from "@/lib/insights";

/**
 * Why these two counts have no number, written once each.
 *
 * They used to live inside a ternary in each `Row`'s `hint`, which meant the
 * *measured* explanation of the metric was written twice per field and the
 * unmeasured half was written where only a hovering mouse would ever find it.
 * `fieldHint` now joins the meaning to whichever reason applies, so rewording
 * the definition cannot leave one branch behind. The em dash itself moved to
 * `FieldValue` — see `lib/field-state.ts` for why this is a type and not a
 * `number | null`.
 */
const PENDING_REVIEW_UNMEASURED =
  "this page does not count the approval queue yet.";
const QUARANTINED_UNMEASURED =
  "this page does not count rejected extractions yet.";

/**
 * A compact label/value row. `dot` marks quality categories; `tone` tints the label.
 * When `hint` is given the label becomes a tooltip trigger — these are Callosum
 * terms of art ("quarantined" is not standard board vocabulary), and the whole
 * point of the card is that a non-technical director can trust what it says.
 */
function Row({
  label,
  value,
  dot,
  tone,
  hint,
}: {
  label: string;
  value: ReactNode;
  dot?: string;
  tone?: string;
  hint?: string;
}) {
  const labelEl = (
    <span className={cn("inline-flex items-center gap-2", tone ?? "text-muted-foreground")}>
      {dot && <span className={cn("size-1.5 rounded-full", dot)} aria-hidden />}
      {label}
    </span>
  );

  return (
    <div className="flex items-center justify-between py-1.5 text-sm">
      {hint ? (
        <Tooltip>
          {/* Dotted underline so the affordance is visible without hovering, and
              a button so it is keyboard-reachable — hover alone would hide this
              from anyone not using a mouse. */}
          <TooltipTrigger
            className="cursor-help rounded-[4px] underline decoration-dotted decoration-border-strong underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
            aria-label={`${label}: ${hint}`}
          >
            {labelEl}
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-[15rem]">
            {hint}
          </TooltipContent>
        </Tooltip>
      ) : (
        labelEl
      )}
      <span className="tabular-nums text-foreground">{value}</span>
    </div>
  );
}

export function MemoryHealth({
  memory,
  reviewVelocity,
  statusSegments,
}: {
  memory: MemoryHealthData | null;
  reviewVelocity: number[] | null;
  statusSegments: StatSegment[];
}) {
  /**
   * `memory === null` is the loading case and renders the skeleton below, so
   * these are only ever read once it is present. Written here rather than inline
   * so the reason travels with the value instead of being restated per branch.
   */
  const pendingReview = fromNullable(memory?.pendingReview, PENDING_REVIEW_UNMEASURED);
  const quarantined = fromNullable(memory?.quarantined, QUARANTINED_UNMEASURED);
  // Counted from the part of the graph that was read, so a large graph has at least these.
  const atLeast = memory?.partial ? "+" : "";

  return (
    <Card className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-4 border-b border-border px-6 py-4">
        <h3 className="text-sm font-semibold text-foreground">Graph health</h3>
        {/* The band reports on the graph; until now there was no way to reach it. */}
        <Link
          href="/memory"
          className="rounded-[6px] text-xs text-accent-emphasis hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
        >
          View the graph →
        </Link>
      </div>

      {memory === null ? (
        <div className="grid gap-6 p-6 md:grid-cols-3">
          <div className="mx-auto size-[132px] rounded-full bg-surface-sunken" />
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-4 w-full rounded bg-surface-sunken" />
            ))}
          </div>
          <div className="space-y-6">
            <div className="h-8 w-full rounded bg-surface-sunken" />
            <div className="h-8 w-full rounded bg-surface-sunken" />
          </div>
        </div>
      ) : (
        <div className="grid gap-x-8 gap-y-6 p-6 md:grid-cols-3">
          {/* Centerpiece: verified share */}
          <div className="flex flex-col items-center justify-center">
            {memory.verifiedPct === null ? (
              <p className="text-2xl font-light text-foreground">{NOT_MEASURED}</p>
            ) : (
              <Gauge value={memory.verifiedPct} caption="Verified" size={150} strokeWidth={9} />
            )}
            <p className="mt-3 max-w-[16rem] text-center text-xs text-muted-foreground">
              {memory.verifiedPct === null
                ? "No approved relationships yet."
                : "Every graph edge carries a located source quote."}
            </p>
          </div>

          {/* Quality before quantity */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">Quality</div>
            <div className="mt-1">
              <Row
                label="Verified"
                value={memory.verifiedPct === null ? NOT_MEASURED : `${memory.verifiedPct}%`}
                dot="bg-success"
                tone="text-success-emphasis"
                hint="Share of graph edges whose evidence quote was located verbatim in the source document. An edge cannot exist without one."
              />
              {/* No endpoint counts either queue yet, and a `0` would read as
                  "nothing waiting" rather than "nobody looked". */}
              <Row
                label="Pending review"
                value={<FieldValue state={pendingReview} />}
                dot="bg-warning"
                tone="text-warning-emphasis"
                hint={fieldHint(
                  pendingReview,
                  "Facts that passed verification and are waiting for a human to approve them. Nothing enters memory unapproved.",
                )}
              />
              <Row
                label="Quarantined"
                value={<FieldValue state={quarantined} />}
                dot="bg-danger"
                tone="text-danger-emphasis"
                hint={fieldHint(
                  quarantined,
                  "Extractions the verifier rejected — kept, not deleted, so the failures stay auditable.",
                )}
              />
            </div>
            <div className="mt-4 text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">Coverage</div>
            <div className="mt-1">
              <Row label="Documents" value={`${memory.documents}${atLeast}`} />
              <Row label="Entities" value={memory.entities.toLocaleString()} />
              <Row label="Edges" value={memory.edges.toLocaleString()} />
              <Row
                label="Relation types"
                value={`${memory.relationTypes}${atLeast}`}
                hint="Distinct ontology relations actually present in the graph — APPROVED, OPPOSED, SUPERSEDES, ALIAS_OF and the rest."
              />
            </div>
          </div>

          {/* Trends */}
          <div className="space-y-6">
            {/* The whole card falls back to the skeleton above while insights
                load, so a null here is not "loading" — it is "no measurement
                exists". Drawing a sparkline anyway would be drawing fiction. */}
            <div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Review throughput</span>
                {reviewVelocity && reviewVelocity.length > 0 && (
                  <span className="text-sm tabular-nums text-foreground">{reviewVelocity[reviewVelocity.length - 1]}</span>
                )}
              </div>
              {reviewVelocity && reviewVelocity.length > 0 ? (
                <>
                  <Sparkline
                    data={reviewVelocity}
                    width={220}
                    height={36}
                    className="mt-2 w-full"
                    ariaLabel="Review throughput per period, oldest to newest"
                  />
                  <p className="mt-1 text-xs text-subtle-foreground">last {reviewVelocity.length} periods</p>
                </>
              ) : (
                <p className="mt-2 text-xs text-subtle-foreground">
                  Not measured — the approval queue is not wired to this build.
                </p>
              )}
            </div>

            <div>
              <span className="text-sm text-muted-foreground">Meeting mix</span>
              <StatBar segments={statusSegments} className="mt-2" ariaLabel="Meetings by status" />
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
