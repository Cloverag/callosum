"use client";

/** What can be done with a decision, and the forms that do it. Shared by the list and the decision's own page. */

import { useState } from "react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { RecordHistory } from "@/components/record-history";
import { useCanEdit, useSession } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { useSaid } from "@/components/ui/said";
import type { BoardMember } from "@/lib/board-members";
import {
  addDecision,
  decisionsApi,
  stanceLabel,
  STANCE_LABEL,
  type Decision,
  type DecisionCorrection,
  type DecisionOutcome,
  type DecisionReplacement,
  type Stance,
} from "@/lib/decisions";
import type { Meeting } from "@/lib/meetings";
import { decisionFields, meetingField, openMeetingsOf, settledField, settleFields } from "@/lib/record-fields";
import { formatDay } from "@/lib/utils";

/** What the open form is for, and the decision it is about. */
type Editing = { to: "add" } | { to: "correct" | "settle" | "replace" | "revisit" | "position"; was: Decision };

const FORM = {
  add: { title: "Add a decision", description: "Everyone in this workspace can read it.", done: "Decision added.", save: "Add decision" },
  correct: {
    title: "Correct this decision",
    description: "Only a proposed decision can be corrected. An approved one is replaced instead.",
    done: "Correction saved.",
    save: undefined,
  },
  settle: {
    title: "Record the outcome",
    description: "This cannot be undone. An approved decision can only be replaced by a new one.",
    done: "Outcome recorded.",
    save: "Record outcome",
  },
  replace: {
    title: "Replace this decision",
    description: "The new decision is recorded as proposed. This one stays in force until the new one is approved.",
    done: "Replacement proposed.",
    save: "Replace decision",
  },
  revisit: {
    title: "Take this decision up again",
    description: "It is recorded as a new, proposed decision. This one stays deferred and links to it.",
    done: "Decision taken up again.",
    save: "Take up again",
  },
  position: {
    title: "Record a position",
    description: "Where a person stood on it. Recording it again for the same person replaces what was there.",
    done: "Position recorded.",
    save: "Record position",
  },
};

/** The buttons of one decision. A move that is not allowed is left out. */
export type Moves = { onCorrect?: () => void; onSettle?: () => void; onReplace?: () => void; onRevisit?: () => void; onPosition?: () => void };

export function DecisionActions({ decision, members = [], onCorrect, onSettle, onReplace, onRevisit, onPosition }: Moves & { decision: Decision; members?: BoardMember[] }) {
  const of = decision.title;
  return (
    <>
      {onSettle && <Button size="sm" variant="secondary" onClick={onSettle} aria-label={`Record outcome: ${of}`}>Record outcome</Button>}
      {onPosition && <Button size="sm" variant="secondary" onClick={onPosition} aria-label={`Record a position: ${of}`}>Record a position</Button>}
      {onReplace && <Button size="sm" variant="secondary" onClick={onReplace} aria-label={`Replace: ${of}`}>Replace</Button>}
      {onRevisit && <Button size="sm" variant="secondary" onClick={onRevisit} aria-label={`Take up again: ${of}`}>Take up again</Button>}
      {onCorrect && <Button size="sm" variant="ghost" onClick={onCorrect} aria-label={`Correct: ${of}`}>Correct</Button>}
      <RecordHistory
        of={of}
        key={decision.version}
        load={() => decisionsApi.history(decision.id)}
        labels={{ title: "Title", rationale: "Rationale", topic: "Topic", requested_approval: "Approval asked for", owner_board_member_id: "Owner", effective_date: "Effective date" }}
        show={(name, value) =>
          name === "effective_date" ? formatDay(value)
            : name === "owner_board_member_id" ? members.find((m) => m.id === value)?.full_name ?? "somebody not on the People list"
              : value}
      />
    </>
  );
}

export function useDecisionWork(meetings: Meeting[] | null, members: BoardMember[] | null, reload: () => Promise<unknown>) {
  const canEdit = useCanEdit();
  const me = useSession()?.context;
  // The decision as it was when the button was pressed, so a reload behind the form cannot
  // quietly hand it a newer version to overwrite.
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  /** Added, without the outcome that was chosen for it. */
  const [half, setHalf] = useState<string | null>(null);

  const openMeetings = openMeetingsOf(meetings ?? []);
  // An editor records anybody's position; a director only their own.
  const voters = (members ?? []).filter((m) => m.active && (canEdit || (me?.role === "director" && m.principal_id === me.principal_id)));

  /** `replacement`: what this one's link leads to. One that was deferred replaces nothing, so another may be proposed. */
  function movesFor(d: Decision, replacement?: { status: string } | null): Moves {
    const open = openMeetings.some((m) => m.id === d.meeting_id);
    const to = (kind: Exclude<Editing["to"], "add">, when: boolean) => (when ? () => setEditing({ to: kind, was: d }) : undefined);
    return {
      onCorrect: to("correct", canEdit && d.status === "proposed" && open),
      onSettle: to("settle", canEdit && d.status === "proposed"),
      onPosition: to("position", d.status === "proposed" && open && voters.length > 0),
      onReplace: to("replace", canEdit && d.status === "approved" && (!d.superseded_by_id || replacement?.status === "deferred") && openMeetings.length > 0),
      onRevisit: to("revisit", canEdit && d.status === "deferred" && !d.superseded_by_id && openMeetings.length > 0),
    };
  }

  function fields(form: Editing): RecordField[] {
    if (form.to === "settle") return settleFields;
    if (form.to === "correct") return decisionFields(form.was, "title", "Decision", members ?? []);
    if (form.to === "position")
      return [
        { name: "board_member_id", label: "Person", kind: "select", required: true, value: voters.length === 1 ? voters[0].id : null, options: voters.map((m) => ({ id: m.id, label: voters.some((o) => o.id !== m.id && o.full_name === m.full_name) ? `${m.full_name}, ${m.organization ?? m.role}` : m.full_name })) },
        { name: "stance", label: "Position", kind: "select", required: true, options: (Object.keys(STANCE_LABEL) as Stance[]).map((s) => ({ id: s, label: stanceLabel(s, form.was.title) })) },
        { name: "comment", label: "Comment", kind: "long" },
      ];
    const isNew = form.to !== "add";
    return [
      meetingField(openMeetings),
      ...decisionFields(form.to === "revisit" ? form.was : null, isNew ? "new_title" : "title", isNew ? "New decision" : "Decision", members ?? []),
      ...(isNew ? [] : [settledField]),
    ];
  }

  async function save(values: Record<string, string | null>, reason: string) {
    if (!editing) return;
    let half: string | null = null;
    if (editing.to === "add") half = await addDecision(values);
    else {
      const { id, version: expected_version } = editing.was;
      if (editing.to === "correct") await decisionsApi.correct(id, { expected_version, reason, ...values } as DecisionCorrection);
      else if (editing.to === "settle")
        await decisionsApi.settle(id, values.new_status as DecisionOutcome, expected_version, values.new_status === "approved" ? values.effective_date ?? undefined : undefined);
      else if (editing.to === "position") await decisionsApi.stance(id, values as { board_member_id: string; stance: Stance; comment: string | null });
      else await decisionsApi.replace(id, { expected_version, ...values } as DecisionReplacement);
    }
    await reload(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setHalf(half);
    if (!half) setAnnouncement(FORM[editing.to].done);
  }

  const dialog = editing && (
    <RecordDialog
      title={FORM[editing.to].title}
      description={FORM[editing.to].description}
      about={"was" in editing ? editing.was.title : undefined}
      record={"was" in editing ? editing.was.id : undefined}
      correcting={editing.to === "correct"}
      saveLabel={FORM[editing.to].save}
      fields={fields(editing)}
      onSave={save}
      onStale={reload}
      onClose={() => setEditing(null)}
    />
  );

  return { add: () => setEditing({ to: "add" }), movesFor, dialog, announcement, half, openMeetings, canEdit };
}
