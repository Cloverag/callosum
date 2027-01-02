"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AddCommitment } from "@/components/add-commitment";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit, useMayReport } from "@/components/session-gate";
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
  isTerminal,
  todayLocal,
  type Commitment,
  type CommitmentCorrection,
  type CommitmentProgress,
  type CommitmentStatus,
} from "@/lib/commitments";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { decisionsApi, type DecisionBrief } from "@/lib/decisions";
import { deliveriesApi, type Channels } from "@/lib/deliveries";
import { PAGE, useLinked, usePaged } from "@/lib/paged";
import { ShowMore } from "@/components/ui/show-more";
import { loadFailedText } from "@/lib/error-text";
import { commitmentFields, progressFields } from "@/lib/record-fields";
import { useSaved } from "@/lib/saved";
import { useFilter } from "@/lib/use-filter";
import { placed, usePlace } from "@/lib/use-place";
import { cn } from "@/lib/utils";
import { CommitmentCard } from "./commitment-card";

/** `filter` is "statuses|outstanding". */
const readCommitments = (filter: string, limit: number, after?: string) => {
  const [statuses, outstanding] = filter.split("|");
  return commitmentsApi.page({ limit, after, today: todayLocal(), status: statuses ? (statuses.split(",") as CommitmentStatus[]) : undefined, open_only: !!outstanding });
};

export default function CommitmentsPage() {
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [channels, setChannels] = useState<Channels | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useFilter(COMMITMENT_STATUSES);
  const [openOnly, setOpenOnly] = useState(false);

  // Read once, so every entry agrees on what day it is.
  const today = useMemo(() => todayLocal(), []);

  const canEdit = useCanEdit();
  const mayReport = useMayReport(members);
  // The commitment as it was when "Correct" was pressed, or the decisions a new one can hang on.
  const [editing, setEditing] = useState<{ was: Commitment } | { decisions: DecisionBrief[] } | null>(null);
  const [updating, setUpdating] = useState<Commitment | null>(null);
  const [decisionsError, setDecisionsError] = useState<ApiError | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  const was = editing && "was" in editing ? editing.was : null;

  const list = usePaged(readCommitments, active.size > 0 || openOnly ? `${[...active].sort().join(",")}|${openOnly ? "open" : ""}` : "");
  const { load, error } = list;
  const commitments = list.page?.items ?? null;

  useSaved(load);
  const linked = useLinked(commitments, list.partial, commitmentsApi.get);
  usePlace(commitments !== null && !linked.waiting);

  const [opening, setOpening] = useState(false);
  function add() {
    setDecisionsError(null);
    setOpening(true);
    decisionsApi.brief().then((decisions) => setEditing({ decisions })).catch((e) => setDecisionsError(asApiError(e))).finally(() => setOpening(false));
  }

  /** Its due date can put it further down than what is loaded; named after the `#`, it is read and shown. */
  function goTo(id: string) {
    if (!commitments || commitments.length < PAGE) return;
    window.history.replaceState(null, "", `#${id}`); // no step of its own for Back
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }

  async function save(values: Record<string, string | null>, reason: string) {
    if (!was) return;
    await commitmentsApi.correct(was.id, { expected_version: was.version, reason, ...values } as CommitmentCorrection);
    const now = await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    if (now?.every((c) => c.id !== was.id)) goTo(was.id);
    setAnnouncement("Correction saved.");
  }

  async function saveUpdate(values: Record<string, string | null>) {
    if (!updating) return;
    await commitmentsApi.update(updating.id, { expected_version: updating.version, ...values } as CommitmentProgress);
    await load(); // before the form closes, or the next click sends a version that is gone
    setUpdating(null);
    setAnnouncement("Update recorded.");
    // Finished work has no "Record update" button to go back to.
    setTimeout(() => document.activeElement === document.body && document.getElementById(updating.id)?.focus());
  }

  const loadMembers = useCallback(() => {
    // Including people who have left: they may still own something here.
    boardMembersApi.list({ active: "all" }).then((all) => { setMembers(all); setMembersError(null); }).catch((e) => setMembersError(asApiError(e)));
  }, []);

  useEffect(() => void load(), [load]);
  useEffect(() => loadMembers(), [loadMembers]);
  // Only an editor sends, and without an answer nothing is offered.
  useEffect(() => {
    if (canEdit) deliveriesApi.channels().then(setChannels, () => {});
  }, [canEdit]);

  // Of every commitment, not of what the filter leaves or of what is loaded.
  const tally = list.last?.counts;
  const counts = useMemo(() => new Map(Object.entries(tally ?? {}) as [CommitmentStatus, number][]), [tally]);
  const overdueCount = list.last?.overdue ?? 0;

  const visible = useMemo(() => {
    if (!commitments) return null;
    const extra = linked.record && !commitments.some((c) => c.id === linked.record!.id) ? [linked.record] : [];
    return [...commitments, ...extra]
      .filter((c) => (active.size === 0 ? true : active.has(c.status)))
      .filter((c) => (openOnly ? isOpen(c) : true));
  }, [commitments, active, openOnly, linked.record]);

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
        {list.last && counts.size > 0 && (
          <button type="button" onClick={() => setOpenOnly((v) => !v)} aria-pressed={openOnly} className={filterButton(openOnly)}>
            Outstanding only
          </button>
        )}
        <StatusFilter statuses={COMMITMENT_STATUSES} label={COMMITMENT_STATUS_LABEL} tone={COMMITMENT_STATUS_TONE} counts={list.last && counts} active={active} onChange={setActive} />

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
                <li key={c.id} id={c.id} tabIndex={-1} className={cn(placed, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus")}>
                  <CommitmentCard
                    commitment={c}
                    members={members}
                    today={today}
                    channels={channels}
                    onChanged={load}
                    onCorrect={canEdit && members && !isTerminal(c.status) ? () => setEditing({ was: c }) : undefined}
                    onUpdate={mayReport(c.owner_board_member_id) && !isTerminal(c.status) ? () => setUpdating(c) : undefined}
                    canSend={canEdit}
                  />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!error && list.page && (
          <ShowMore shown={list.page.items.length} total={list.page.total} busy={list.busy} error={list.moreError} onMore={list.more} />
        )}
      </div>

      {updating && (
        <RecordDialog
          title="Record an update"
          saveLabel="Record update"
          about={updating.title}
          record={updating.id}
          description="It is added to the trail and cannot be edited afterwards."
          fields={progressFields(updating, undefined, canEdit)}
          onSave={saveUpdate}
          onStale={load}
          onClose={() => setUpdating(null)}
        />
      )}

      {editing && "decisions" in editing && (
        <AddCommitment
          members={members ?? []}
          decisions={editing.decisions}
          onAdded={async (added) => {
            await load();
            setEditing(null);
            goTo(added.id);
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
