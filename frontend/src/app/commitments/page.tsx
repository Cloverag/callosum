"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Plus } from "lucide-react";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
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

/**
 * Commitments — what the board asked for, who owes it, and by when.
 *
 * "Today" is computed **once**, here, and passed down. `isOverdue` takes it as a
 * parameter for the same reason the Python does: a value that changes under the
 * caller makes a report irreproducible, and every card on this page must agree about
 * what day it is.
 *
 * The directory is fetched with `active: "all"` — a departed director may
 * still own historic work, and filtering them out would render those commitments as
 * ownerless rather than as inherited.
 */
export default function CommitmentsPage() {
  const [commitments, setCommitments] = useState<Commitment[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useState<Set<CommitmentStatus>>(new Set());
  const [openOnly, setOpenOnly] = useState(false);

  // One value for the whole render, not one per card.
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
    boardMembersApi.list({ active: "all" }).then(setMembers).catch((e) => setMembersError(asApiError(e)));
  }, [load]);

  // Counts describe the data, not the current view, so a chip never reports zero for
  // a status that exists.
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

  function toggle(s: CommitmentStatus) {
    setActive((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  const filtersActive = active.size > 0 || openOnly;

  return (
    <div className="p-8">
      <PageHeader
        title="Commitments"
        description="What the board asked for, who owes it, and by when."
        icon={<ClipboardCheck />}
        actions={canEdit && members && (
          <Button onClick={add}>
            <Plus />
            Add commitment
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>
      {decisionsError && (
        <p role="alert" className="mt-4 text-sm text-danger-emphasis">{loadFailedText("Decisions", decisionsError)}</p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {/* "Outstanding" is the question a board actually asks, and no single status
            answers it — open, in progress and blocked are all still owed. */}
        <button
          type="button"
          onClick={() => setOpenOnly((v) => !v)}
          aria-pressed={openOnly}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
            openOnly
              ? "border-accent-border bg-accent-subtle text-accent-emphasis"
              : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
          )}
        >
          Outstanding only
        </button>

        <span className="mx-1 h-4 w-px bg-border" aria-hidden />

        {COMMITMENT_STATUSES.map((s) => {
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
              <span className={cn("size-1.5 rounded-full", COMMITMENT_STATUS_DOT[s])} aria-hidden />
              {COMMITMENT_STATUS_LABEL[s]}
              <span className="tabular-nums">{n}</span>
            </button>
          );
        })}

        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              setActive(new Set());
              setOpenOnly(false);
            }}
            className="rounded-[6px] px-2 py-1 text-xs text-accent-emphasis hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Clear
          </button>
        )}
      </div>

      {/* Counted from the same `today` every card uses, so the summary cannot
          disagree with the rows beneath it. */}
      {overdueCount > 0 && (
        <p className="mt-4 text-xs font-medium text-danger-emphasis">
          {overdueCount} outstanding {overdueCount === 1 ? "commitment is" : "commitments are"} past
          its due date.
        </p>
      )}

      {membersError && !error && (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">
          {loadFailedText("Owner names", membersError)}
        </p>
      )}

      <div className="mt-6 space-y-4">
        {error ? (
          <LoadFailed what="Commitments" error={error} />
        ) : visible === null ? (
          <ListLoading what="commitments" />
        ) : visible.length === 0 ? (
          <Card className="p-10 text-center">
            <p className="text-sm text-muted-foreground">
              {filtersActive ? "No commitments match these filters." : "No commitments yet."}
            </p>
          </Card>
        ) : (
          visible.map((c) => (
            <div key={c.id} id={c.id} className="scroll-mt-8">
              <CommitmentCard
                commitment={c}
                members={members}
                today={today}
                onCorrect={canEdit && members && !isTerminal(c.status) ? () => setEditing({ was: c }) : undefined}
                onUpdate={canEdit && !isTerminal(c.status) ? () => setUpdating(c) : undefined}
              />
            </div>
          ))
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
