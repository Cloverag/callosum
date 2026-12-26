"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { StatusFilter, filterButton } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import {
  COMMITMENT_STATUSES,
  COMMITMENT_STATUS_DOT,
  COMMITMENT_STATUS_LABEL,
  COMMITMENT_TRANSITIONS,
  commitmentsApi,
  isOpen,
  isOverdue,
  isTerminal,
  todayLocal,
  type Commitment,
  type CommitmentCorrection,
  type CommitmentCreate,
  type CommitmentProgress,
  type CommitmentStatus,
} from "@/lib/commitments";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { decisionsApi, takesWork, type Decision } from "@/lib/decisions";
import { loadFailedText } from "@/lib/error-text";
import { CommitmentCard } from "./commitment-card";

export default function CommitmentsPage() {
  const [commitments, setCommitments] = useState<Commitment[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useState<Set<CommitmentStatus>>(new Set());
  const [openOnly, setOpenOnly] = useState(false);

  // Read once, so every entry agrees on what day it is.
  const today = useMemo(() => todayLocal(), []);

  const canEdit = useCanEdit();
  // The commitment as it was when "Correct" was pressed, or the decisions a new one can hang on.
  const [editing, setEditing] = useState<{ was: Commitment } | { decisions: Decision[] } | null>(null);
  const [updating, setUpdating] = useState<Commitment | null>(null);
  const [decisionsError, setDecisionsError] = useState<ApiError | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const was = editing && "was" in editing ? editing.was : null;

  const load = useCallback(
    () => commitmentsApi.list().then(setCommitments).catch((e) => setError(asApiError(e))),
    [],
  );

  function add() {
    setDecisionsError(null);
    decisionsApi.list().then((decisions) => setEditing({ decisions })).catch((e) => setDecisionsError(asApiError(e)));
  }

  async function save(values: Record<string, string | null>, reason: string) {
    if (was) await commitmentsApi.correct(was.id, { expected_version: was.version, reason, ...values } as CommitmentCorrection);
    else await commitmentsApi.create(values as CommitmentCreate);
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement(was ? "Correction saved." : "Commitment added.");
  }

  async function saveUpdate(values: Record<string, string | null>) {
    if (!updating) return;
    await commitmentsApi.update(updating.id, { expected_version: updating.version, ...values } as CommitmentProgress);
    await load(); // before the form closes, or the next click sends a version that is gone
    setUpdating(null);
    setAnnouncement("Update recorded.");
  }

  useEffect(() => {
    void load();
    // Including people who have left: they may still own something here.
    boardMembersApi.list({ active: "all" }).then(setMembers).catch((e) => setMembersError(asApiError(e)));
  }, [load]);

  // Of every commitment, not of what the filter leaves.
  const counts = useMemo(() => {
    const c = new Map<CommitmentStatus, number>();
    for (const x of commitments ?? []) c.set(x.status, (c.get(x.status) ?? 0) + 1);
    return c;
  }, [commitments]);

  const overdueCount = useMemo(
    () => (commitments ?? []).filter((c) => isOverdue(c, today)).length,
    [commitments, today],
  );

  const visible = useMemo(() => {
    if (!commitments) return null;
    return commitments
      .filter((c) => (active.size === 0 ? true : active.has(c.status)))
      .filter((c) => (openOnly ? isOpen(c) : true));
  }, [commitments, active, openOnly]);

  const filtersActive = active.size > 0 || openOnly;

  return (
    <div className="page">
      <PageHeader
        title="Commitments"
        description="What the board asked for, who owes it, and by when."
        actions={canEdit && members && (
          <Button onClick={add}>
            Add commitment
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>
      {decisionsError && (
        <p role="alert" className="mt-4 text-sm text-danger-emphasis">{loadFailedText("Decisions", decisionsError)}</p>
      )}

      <div className="mt-6 flex min-h-8 flex-wrap items-center gap-2">
        {/* Open, in progress and blocked are all still owed, so no one status answers "what is left?" */}
        {commitments && commitments.length > 0 && (
          <button type="button" onClick={() => setOpenOnly((v) => !v)} aria-pressed={openOnly} className={filterButton(openOnly)}>
            Outstanding only
          </button>
        )}
        <StatusFilter statuses={COMMITMENT_STATUSES} label={COMMITMENT_STATUS_LABEL} dot={COMMITMENT_STATUS_DOT} counts={commitments && counts} active={active} onChange={setActive} />

        {filtersActive && (
          <Button size="sm" variant="ghost" onClick={() => { setActive(new Set()); setOpenOnly(false); }}>Clear</Button>
        )}
      </div>

      {overdueCount > 0 && (
        <p className="mt-4 text-sm font-medium text-danger-emphasis">
          {overdueCount} {overdueCount === 1 ? "commitment is" : "commitments are"} overdue.
        </p>
      )}

      {membersError && !error && (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">
          {loadFailedText("Owner names", membersError)}
        </p>
      )}

      <div className="mt-4">
        {error ? (
          <LoadFailed what="Commitments" error={error} />
        ) : visible === null ? (
          <ListLoading what="commitments" />
        ) : visible.length === 0 ? (
          <EmptyList title={filtersActive ? "No commitments match these filters." : "No commitments yet."}>
            {!filtersActive && (canEdit ? "Add what somebody agreed to do, or approve an action the AI suggests from your meeting notes." : "They appear here once somebody owns one.")}
          </EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((c) => (
                <li key={c.id} id={c.id} className="scroll-mt-8">
                  <CommitmentCard
                    commitment={c}
                    members={members}
                    today={today}
                    onCorrect={canEdit && members && !isTerminal(c.status) ? () => setEditing({ was: c }) : undefined}
                    onUpdate={canEdit && !isTerminal(c.status) ? () => setUpdating(c) : undefined}
                  />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {updating && (
        <RecordDialog
          title="Record an update"
          description="It is added to the trail and cannot be edited afterwards."
          fields={[
            { name: "note", label: "What happened", kind: "long", required: true },
            {
              name: "new_status", label: "New status", kind: "select",
              options: COMMITMENT_TRANSITIONS[updating.status].map((s) => ({ id: s, label: COMMITMENT_STATUS_LABEL[s] })),
            },
          ]}
          onSave={saveUpdate}
          onStale={load}
          onClose={() => setUpdating(null)}
        />
      )}

      {editing && (
        <RecordDialog
          title={was ? "Correct this commitment" : "Add a commitment"}
          description={was ? "For a change of status, record an update instead." : "Whoever can read the decision can read this."}
          correcting={was !== null}
          fields={[
            ...("decisions" in editing
              ? [{ name: "decision_id", label: "Decision it belongs to", kind: "select" as const, required: true, options: editing.decisions.filter(takesWork).map((d) => ({ id: d.id, label: d.title })) }]
              : []),
            { name: "title", label: "What will be done", required: true, value: was?.title },
            {
              name: "owner_board_member_id", label: "Owner", kind: "select", required: true, value: was?.owner_board_member_id,
              // Someone who has left cannot take on work, but still shows as the owner they were.
              options: (members ?? []).filter((m) => m.active || m.id === was?.owner_board_member_id).map((m) => ({ id: m.id, label: m.full_name })),
            },
            { name: "due_date", label: "Due date", kind: "date", value: was?.due_date },
            { name: "accountable_team", label: "Team", value: was?.accountable_team },
            { name: "detail", label: "Detail", kind: "long", value: was?.detail },
          ]}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
