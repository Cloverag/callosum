"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AddCommitment } from "@/components/add-commitment";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { StatusFilter, filterButton } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import {
  COMMITMENT_STATUSES,
  COMMITMENT_STATUS_TONE,
  COMMITMENT_STATUS_LABEL,
  commitmentsApi,
  isOpen,
  isOverdue,
  isTerminal,
  todayLocal,
  type Commitment,
  type CommitmentCorrection,
  type CommitmentProgress,
  type CommitmentStatus,
} from "@/lib/commitments";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { decisionsApi, type Decision } from "@/lib/decisions";
import { loadFailedText } from "@/lib/error-text";
import { commitmentFields, progressFields } from "@/lib/record-fields";
import { useSaved } from "@/lib/saved";
import { useFilter } from "@/lib/use-filter";
import { placed, usePlace } from "@/lib/use-place";
import { CommitmentCard } from "./commitment-card";

export default function CommitmentsPage() {
  const [commitments, setCommitments] = useState<Commitment[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useFilter(COMMITMENT_STATUSES);
  const [openOnly, setOpenOnly] = useState(false);

  // Read once, so every entry agrees on what day it is.
  const today = useMemo(() => todayLocal(), []);

  const canEdit = useCanEdit();
  // The commitment as it was when "Correct" was pressed, or the decisions a new one can hang on.
  const [editing, setEditing] = useState<{ was: Commitment } | { decisions: Decision[] } | null>(null);
  const [updating, setUpdating] = useState<Commitment | null>(null);
  const [decisionsError, setDecisionsError] = useState<ApiError | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  const was = editing && "was" in editing ? editing.was : null;

  const load = useCallback(
    () => commitmentsApi.list().then(setCommitments).catch((e) => setError(asApiError(e))),
    [],
  );

  useSaved(load);
  usePlace(commitments !== null);

  const [opening, setOpening] = useState(false);
  function add() {
    setDecisionsError(null);
    setOpening(true);
    decisionsApi.list().then((decisions) => setEditing({ decisions })).catch((e) => setDecisionsError(asApiError(e))).finally(() => setOpening(false));
  }

  async function save(values: Record<string, string | null>, reason: string) {
    if (!was) return;
    await commitmentsApi.correct(was.id, { expected_version: was.version, reason, ...values } as CommitmentCorrection);
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement("Correction saved.");
  }

  async function saveUpdate(values: Record<string, string | null>) {
    if (!updating) return;
    await commitmentsApi.update(updating.id, { expected_version: updating.version, ...values } as CommitmentProgress);
    await load(); // before the form closes, or the next click sends a version that is gone
    setUpdating(null);
    setAnnouncement("Update recorded.");
  }

  const loadTitles = useCallback(() => {
    // Only for the link to where each one came from, so the page stands without it.
    decisionsApi.list().then((all) => setTitles(new Map(all.map((d) => [d.id, d.title]))), () => {});
  }, []);

  const loadMembers = useCallback(() => {
    // Including people who have left: they may still own something here.
    boardMembersApi.list({ active: "all" }).then((all) => { setMembers(all); setMembersError(null); }).catch((e) => setMembersError(asApiError(e)));
  }, []);

  useEffect(() => {
    void load();
    loadTitles();
    loadMembers();
  }, [load, loadMembers, loadTitles]);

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
        actions={canEdit && (
          <Button disabled={!members} loading={opening} onClick={add}>
            Add commitment
          </Button>
        )}
      />
      <Said>{announcement}</Said>
      {decisionsError && (
        <p role="alert" className="mt-4 text-sm text-danger-emphasis">{loadFailedText("Decisions", decisionsError)}</p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        {/* Open, in progress and blocked are all still owed, so no one status answers "what is left?" */}
        {commitments && commitments.length > 0 && (
          <button type="button" onClick={() => setOpenOnly((v) => !v)} aria-pressed={openOnly} className={filterButton(openOnly)}>
            Outstanding only
          </button>
        )}
        <StatusFilter statuses={COMMITMENT_STATUSES} label={COMMITMENT_STATUS_LABEL} tone={COMMITMENT_STATUS_TONE} counts={commitments && counts} active={active} onChange={setActive} />

        {filtersActive && (
          <Button size="sm" variant="ghost" onClick={() => { setActive(new Set()); setOpenOnly(false); }}>Clear</Button>
        )}
      </div>

      {overdueCount > 0 && (
        <p className="mt-4 w-fit rounded-(--radius-control) bg-danger-subtle px-3 py-1.5 text-sm font-medium text-danger-emphasis">
          {overdueCount} {overdueCount === 1 ? "commitment is" : "commitments are"} overdue.
        </p>
      )}

      {membersError && !error && (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">
          {loadFailedText("Owner names", membersError)} Nothing can be added until they are.{" "}
          <Button size="sm" variant="ghost" className="-my-1" onClick={loadMembers}>Try again</Button>
        </p>
      )}

      <div className="mt-6">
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
                <li key={c.id} id={c.id} className={placed}>
                  <CommitmentCard
                    commitment={c}
                    members={members}
                    today={today}
                    decisionTitle={titles.get(c.decision_id)}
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
          saveLabel="Record update"
          about={updating.title}
          record={updating.id}
          description="It is added to the trail and cannot be edited afterwards."
          fields={progressFields(updating)}
          onSave={saveUpdate}
          onStale={load}
          onClose={() => setUpdating(null)}
        />
      )}

      {editing && "decisions" in editing && (
        <AddCommitment
          members={members ?? []}
          decisions={editing.decisions}
          onAdded={async () => {
            await load();
            loadTitles();
            setEditing(null);
            setAnnouncement("Commitment added.");
          }}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}

      {was && (
        <RecordDialog
          title="Correct this commitment"
          record={was.id}
          description="For a change of status, record an update instead."
          correcting
          fields={commitmentFields(members ?? [], was)}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
