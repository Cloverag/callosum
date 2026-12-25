"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Gavel, Plus } from "lucide-react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  DECISION_LOCKED_MEETING_STATUSES,
  DECISION_STATUSES,
  DECISION_STATUS_DOT,
  DECISION_STATUS_LABEL,
  DECISION_TRANSITIONS,
  decisionsApi,
  type Decision,
  type DecisionCorrection,
  type DecisionCreate,
  type DecisionOutcome,
  type DecisionReplacement,
  type DecisionStatus,
} from "@/lib/decisions";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { DecisionCard } from "./decision-card";
import { StanceLegend } from "./stance-bar";

/** What the open form is for, and the decision it is about. */
type Editing = { to: "add" } | { to: "correct" | "settle" | "replace" | "revisit"; was: Decision };

const FORM = {
  add: { title: "Add a decision", description: "It is recorded as proposed. Everyone in this workspace can read it.", done: "Decision added." },
  correct: {
    title: "Correct this decision",
    description: "Only a proposed decision can be corrected. An approved one is replaced instead.",
    done: "Correction saved.",
  },
  settle: {
    title: "Record the outcome",
    description: "This cannot be undone. An approved decision can only be replaced by a new one.",
    done: "Outcome recorded.",
  },
  replace: {
    title: "Replace this decision",
    description: "The new decision is recorded as proposed. This one stays in force until the new one is approved.",
    done: "Replacement proposed.",
  },
  revisit: {
    title: "Take this decision up again",
    description: "It is recorded as a new, proposed decision. This one stays deferred and links to it.",
    done: "Decision taken up again.",
  },
};

export default function DecisionsPage() {
  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [active, setActive] = useState<Set<DecisionStatus>>(new Set());
  const canEdit = useCanEdit();
  // The decision as it was when "Correct" was pressed, so a reload behind the form cannot
  // quietly hand it a newer version to overwrite.
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(
    () =>
      Promise.all([meetingsApi.list(), decisionsApi.list()])
        .then(([ms, all]) => {
          setMeetings(ms);
          setDecisions(all);
        })
        .catch((e) => setError(asApiError(e))),
    [],
  );
  useEffect(() => void load(), [load]);

  const openMeetings = (meetings ?? []).filter((m) => !DECISION_LOCKED_MEETING_STATUSES.has(m.status));
  const mayCorrect = (d: Decision) =>
    canEdit && d.status === "proposed" && openMeetings.some((m) => m.id === d.meeting_id);

  async function save(values: Record<string, string | null>, reason: string) {
    if (!editing) return;
    if (editing.to === "add") await decisionsApi.create(values as DecisionCreate);
    else {
      const { id, version: expected_version } = editing.was;
      if (editing.to === "correct") await decisionsApi.correct(id, { expected_version, reason, ...values } as DecisionCorrection);
      else if (editing.to === "settle") await decisionsApi.settle(id, values.new_status as DecisionOutcome, expected_version);
      else await decisionsApi.replace(id, { expected_version, ...values } as DecisionReplacement);
    }
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement(FORM[editing.to].done);
  }

  const meetingTitle = useMemo(() => {
    const byId = new Map((meetings ?? []).map((m) => [m.id, m.title]));
    return (id: string) => byId.get(id);
  }, [meetings]);

  // Counts come from the unfiltered set, so a filter chip never reports zero for
  // a status that exists — the count describes the data, not the current view.
  const counts = useMemo(() => {
    const c = new Map<DecisionStatus, number>();
    for (const d of decisions ?? []) c.set(d.status, (c.get(d.status) ?? 0) + 1);
    return c;
  }, [decisions]);

  const visible = useMemo(() => {
    if (!decisions) return null;
    return active.size === 0 ? decisions : decisions.filter((d) => active.has(d.status));
  }, [decisions, active]);

  function toggle(s: DecisionStatus) {
    setActive((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  return (
    <div className="p-8">
      <PageHeader
        title="Decisions"
        description="What the board decided, who stood where, and what they said."
        icon={<Gavel />}
        actions={canEdit && meetings && (
          <Button onClick={() => setEditing({ to: "add" })}>
            <Plus />
            Add decision
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>

      {/* Filters. Empty selection means "everything" rather than "nothing" — the
          more useful default, and it makes the cleared state a single click. */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {DECISION_STATUSES.map((s) => {
          const on = active.has(s);
          const n = counts.get(s) ?? 0;
          return (
            <button
              key={s}
              type="button"
              onClick={() => toggle(s)}
              aria-pressed={on}
              disabled={n === 0}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                "disabled:cursor-not-allowed disabled:opacity-40",
                on
                  ? "border-accent-border bg-accent-subtle text-accent-emphasis"
                  : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
              )}
            >
              <span className={cn("size-1.5 rounded-full", DECISION_STATUS_DOT[s])} aria-hidden />
              {DECISION_STATUS_LABEL[s]}
              <span className="tabular-nums">{n}</span>
            </button>
          );
        })}
        {active.size > 0 && (
          <button
            type="button"
            onClick={() => setActive(new Set())}
            className="rounded-[6px] px-2 py-1 text-xs text-accent-emphasis hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Clear
          </button>
        )}
      </div>

      <div className="mt-4">
        <StanceLegend />
      </div>

      <div className="mt-6 space-y-4">
        {error ? (
          <LoadFailed what="Decisions" error={error} />
        ) : visible === null ? (
          <ListLoading what="decisions" />
        ) : visible.length === 0 ? (
          <Card className="p-10 text-center">
            <p className="text-sm text-muted-foreground">
              {active.size > 0 ? "No decisions match these filters." : "No decisions yet."}
            </p>
          </Card>
        ) : (
          visible.map((d) => (
            // id anchors the supersession links between cards.
            <div key={d.id} id={d.id} className="scroll-mt-8">
              <DecisionCard
                decision={d}
                all={decisions ?? []}
                meetingTitle={meetingTitle(d.meeting_id)}
                onCorrect={mayCorrect(d) ? () => setEditing({ to: "correct", was: d }) : undefined}
                onSettle={canEdit && d.status === "proposed" ? () => setEditing({ to: "settle", was: d }) : undefined}
                onReplace={
                  canEdit && d.status === "approved" && !d.superseded_by_id && openMeetings.length > 0
                    ? () => setEditing({ to: "replace", was: d })
                    : undefined
                }
                onRevisit={
                  canEdit && d.status === "deferred" && !d.superseded_by_id && openMeetings.length > 0
                    ? () => setEditing({ to: "revisit", was: d })
                    : undefined
                }
              />
            </div>
          ))
        )}
      </div>

      {editing && (
        <RecordDialog
          title={FORM[editing.to].title}
          description={FORM[editing.to].description}
          correcting={editing.to === "correct"}
          fields={fieldsFor(editing, openMeetings)}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function fieldsFor(editing: Editing, openMeetings: Meeting[]): RecordField[] {
  if (editing.to === "settle") {
    return [{
      name: "new_status", label: "What did the board decide?", kind: "select", required: true,
      options: DECISION_TRANSITIONS.proposed.map((s) => ({ id: s, label: DECISION_STATUS_LABEL[s] })),
    }];
  }
  const meeting: RecordField = {
    name: "meeting_id", label: "Meeting", kind: "select", required: true,
    options: openMeetings.map((m) => ({ id: m.id, label: m.title })),
  };
  const was = editing.to === "correct" || editing.to === "revisit" ? editing.was : null;
  const isNew = editing.to === "replace" || editing.to === "revisit";
  return [
    ...(editing.to === "correct" ? [] : [meeting]),
    { name: isNew ? "new_title" : "title", label: isNew ? "New decision" : "Decision", required: true, value: was?.title },
    { name: "rationale", label: "Rationale", kind: "long", value: was?.rationale },
  ];
}
