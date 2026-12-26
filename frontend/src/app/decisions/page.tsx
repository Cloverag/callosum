"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useFilter } from "@/lib/use-filter";
import { StatusFilter } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import {
  addDecision,
  DECISION_STATUSES,
  DECISION_STATUS_TONE,
  DECISION_STATUS_LABEL,
  decisionsApi,
  type Decision,
  type DecisionCorrection,
  type DecisionOutcome,
  type DecisionReplacement,
  type DecisionStatus,
} from "@/lib/decisions";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { decisionFields, meetingField, openMeetingsOf, outcomeFields, settledField } from "@/lib/record-fields";
import { unrecorded } from "@/lib/graph";
import { Unrecorded } from "@/components/unrecorded";
import { announceSaved, useSaved } from "@/lib/saved";
import { useMemory } from "@/lib/use-memory";
import { placed, usePlace } from "@/lib/use-place";
import { DecisionCard } from "./decision-card";

/** What the open form is for, and the decision it is about. */
type Editing = { to: "add" } | { to: "correct" | "settle" | "replace" | "revisit"; was: Decision };

const FORM = {
  add: { title: "Add a decision", description: "Everyone in this workspace can read it.", done: "Decision added." },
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
  const [active, setActive] = useFilter(DECISION_STATUSES);
  const canEdit = useCanEdit();
  // The decision as it was when "Correct" was pressed, so a reload behind the form cannot
  // quietly hand it a newer version to overwrite.
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  /** Added, without the outcome that was chosen for it. */
  const [half, setHalf] = useState<string | null>(null);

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
  useSaved(load);
  const memory = useMemory();
  // The quotes push the list down when they arrive, so a link lands only after them.
  usePlace(decisions !== null && memory !== undefined);

  const openMeetings = openMeetingsOf(meetings ?? []);
  const mayCorrect = (d: Decision) =>
    canEdit && d.status === "proposed" && openMeetings.some((m) => m.id === d.meeting_id);

  async function save(values: Record<string, string | null>, reason: string) {
    if (!editing) return;
    let half: string | null = null;
    if (editing.to === "add") half = await addDecision(values);
    else {
      const { id, version: expected_version } = editing.was;
      if (editing.to === "correct") await decisionsApi.correct(id, { expected_version, reason, ...values } as DecisionCorrection);
      else if (editing.to === "settle") await decisionsApi.settle(id, values.new_status as DecisionOutcome, expected_version);
      else await decisionsApi.replace(id, { expected_version, ...values } as DecisionReplacement);
    }
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setHalf(half);
    if (!half) setAnnouncement(FORM[editing.to].done);
  }

  const meetingById = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, m])), [meetings]);

  // Of every decision, not of what the filter leaves.
  const counts = useMemo(() => {
    const c = new Map<DecisionStatus, number>();
    for (const d of decisions ?? []) c.set(d.status, (c.get(d.status) ?? 0) + 1);
    return c;
  }, [decisions]);

  // The memory can hold a decision that this list does not, and a reader who sees both asks why.
  const left = { ...unrecorded(decisions ? memory ?? null : null, null, decisions?.map((d) => d.title) ?? [], []), work: [] };

  const visible = useMemo(() => {
    if (!decisions) return null;
    // What still needs an outcome first; the sort is stable, so the server's order holds within each group.
    return decisions
      .filter((d) => active.size === 0 || active.has(d.status))
      .sort((a, b) => Number(b.status === "proposed") - Number(a.status === "proposed"));
  }, [decisions, active]);

  return (
    <div className="page">
      <PageHeader
        title="Decisions"
        description="What the board decided, who stood where, and what they said."
        actions={canEdit && (
          <Button disabled={!meetings} onClick={() => setEditing({ to: "add" })}>
            Add decision
          </Button>
        )}
      />
      <Said>{announcement}</Said>

      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        <StatusFilter statuses={DECISION_STATUSES} label={DECISION_STATUS_LABEL} tone={DECISION_STATUS_TONE} counts={decisions && counts} active={active} onChange={setActive} />
        {active.size > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setActive(new Set())}>Clear</Button>
        )}
      </div>

      {half && <p role="alert" className="mt-4 text-sm text-danger-emphasis">{half}</p>}
      {memory === null && !error && (
        <p role="alert" className="mt-4 text-sm text-foreground">
          The memory could not be loaded. A decision here may have been replaced since, and some quotes are missing.{" "}
          <Button size="sm" variant="ghost" className="-my-1" onClick={announceSaved}>Try again</Button>
        </p>
      )}

      <div className="mt-6">
        {error ? (
          <LoadFailed what="Decisions" error={error} />
        ) : visible === null ? (
          <ListLoading what="decisions" />
        ) : visible.length === 0 ? (
          <EmptyList title={active.size > 0 ? "No decisions match these filters." : "No decisions yet."}>
            {active.size === 0 && (canEdit ? "Add one, or approve one the AI suggests from your meeting notes." : "They appear here once the board records one.")}
          </EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((d) => (
                // A replaced decision links to its replacement by id.
                <li key={d.id} id={d.id} className={placed}>
                  <DecisionCard
                    decision={d}
                    all={decisions ?? []}
                    memory={memory ?? null}
                    meetingTitle={meetingById.get(d.meeting_id)?.title}
                    meetingDate={meetingById.get(d.meeting_id)?.scheduled_start}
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
                </li>
              ))}
            </ul>
          </Card>
        )}
        {active.size === 0 && left.decisions.length > 0 && (
          <Card className="mt-6 px-5 pt-5 pb-2 sm:px-6">
            <h2 className="text-lg font-semibold text-foreground">Named in your documents, not recorded here</h2>
            <Unrecorded left={left} closed={(meeting) => !openMeetings.some((m) => m.title === meeting)} />
          </Card>
        )}
      </div>

      {editing && (
        <RecordDialog
          title={FORM[editing.to].title}
          description={FORM[editing.to].description}
          about={"was" in editing ? editing.was.title : undefined}
          record={"was" in editing ? editing.was.id : undefined}
          correcting={editing.to === "correct"}
          saveLabel={{ add: "Add decision", settle: "Record outcome", replace: "Replace decision", revisit: "Take up again", correct: undefined }[editing.to]}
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
  if (editing.to === "settle") return outcomeFields;
  if (editing.to === "correct") return decisionFields(editing.was);
  const isNew = editing.to !== "add";
  return [
    meetingField(openMeetings),
    ...decisionFields(editing.to === "revisit" ? editing.was : null, isNew ? "new_title" : "title", isNew ? "New decision" : "Decision"),
    ...(isNew ? [] : [settledField]),
  ];
}
