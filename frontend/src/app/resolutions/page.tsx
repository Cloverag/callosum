"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { placed, usePlace } from "@/lib/use-place";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { useCanEdit, useSession } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useFilter } from "@/lib/use-filter";
import { useSaved } from "@/lib/saved";
import { StatusFilter } from "@/components/ui/status-filter";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import {
  RESOLUTION_STATUSES,
  RESOLUTION_STATUS_TONE,
  RESOLUTION_STATUS_LABEL,
  VOTE_LABEL,
  VOTE_ORDER,
  resolutionsApi,
  type Resolution,
  type ResolutionStatus,
  type Vote,
} from "@/lib/resolutions";
import { boardMembersApi, namedApart, type BoardMember } from "@/lib/board-members";
import { commitmentsApi, type CommitmentBrief } from "@/lib/commitments";
import { toldApart } from "@/lib/utils";
import { DECISION_LOCKED_MEETING_STATUSES, DECISION_STATUS_LABEL, decisionsApi, takesWork, type DecisionBrief } from "@/lib/decisions";
import { meetingsApi } from "@/lib/meetings";
import { loadFailedText } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { useMemory } from "@/lib/use-memory";
import { SeatNotice } from "@/components/seat-notice";
import { ResolutionCard } from "./resolution-card";

/** What the open form is for, and the resolution it is about. */
type Editing = { to: "draft" } | { to: "edit" | "vote" | "settle" | "amend" | "commit"; was: Resolution };

type Writable = { decisions: DecisionBrief[]; dead: Set<string>; commitments: CommitmentBrief[]; all: DecisionBrief[] };

const FORM = {
  draft: { title: "Draft a resolution", description: "Whoever can read the decision can read this.", done: "Resolution drafted." },
  edit: { title: "Edit the draft", description: "Votes already recorded stay as they are.", done: "Draft saved." },
  vote: {
    title: "Record a vote",
    description: "It can be changed until the outcome is recorded. The votes do not decide the outcome.",
    done: "Vote recorded.",
  },
  settle: {
    title: "Record the outcome",
    description: "This cannot be undone, and no more votes can be recorded.",
    done: "Outcome recorded.",
  },
  amend: {
    title: "Amend this resolution",
    description: "This drafts a new version with no votes. The adopted one stays in force until the new one is adopted.",
    done: "Amendment drafted.",
  },
  commit: { title: "Make it an action", description: "It is added to Commitments, linked to this resolution.", done: "Added to Commitments." },
};

export default function ResolutionsPage() {
  const [resolutions, setResolutions] = useState<Resolution[] | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useFilter(RESOLUTION_STATUSES);
  const [error, setError] = useState<ApiError | null>(null);

  const canEdit = useCanEdit();
  const memory = useMemory();
  const me = useSession()?.context;
  // Decisions whose meeting still takes changes, and the actions resolutions already became.
  // `null` until loaded: without them nothing here can be offered honestly.
  const [writable, setWritable] = useState<Writable | null>(null);
  const [writableError, setWritableError] = useState<ApiError | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useSaid();

  const load = useCallback(async () => {
    // A failed request is not an empty list.
    await Promise.all([
      resolutionsApi.list().then(setResolutions).catch((e) => setError(asApiError(e))),
      // Including people who have left: their votes are still on record.
      boardMembersApi.list({ active: "all" }).then(setMembers).catch((e) => setMembersError(asApiError(e))),
      Promise.all([decisionsApi.brief(), meetingsApi.list(), commitmentsApi.brief()])
        .then(([decisions, meetings, commitments]) => {
          const closed = new Set(meetings.filter((m) => DECISION_LOCKED_MEETING_STATUSES.has(m.status)).map((m) => m.id));
          setWritable({
            decisions: decisions.filter((d) => !closed.has(d.meeting_id) && takesWork(d)),
            // Turned down or replaced: a resolution can no longer carry these out.
            dead: new Set(decisions.filter((d) => !takesWork(d)).map((d) => d.id)),
            commitments,
            all: decisions,
          });
        })
        .catch((e) => setWritableError(asApiError(e))),
    ]);
  }, []);
  useEffect(() => void load(), [load]);
  useSaved(load);
  usePlace(resolutions !== null);

  const activeMembers = (members ?? []).filter((m) => m.active);
  // An editor records anybody's vote; a director only their own.
  const voters = canEdit
    ? activeMembers
    : activeMembers.filter((m) => me?.role === "director" && m.principal_id === me.principal_id);
  const decisions = writable?.decisions ?? [];

  function actionsFor(r: Resolution): { label: string; onClick: () => void }[] {
    if (!writable) return [];
    const open = writable.decisions.some((d) => d.id === r.decision_id);
    const offer = (label: string, to: Exclude<Editing["to"], "draft">, when: boolean) =>
      when ? [{ label, onClick: () => setEditing({ to, was: r }) }] : [];
    if (r.status === "draft")
      return [
        ...offer("Record vote", "vote", open && voters.length > 0),
        ...offer("Record outcome", "settle", canEdit),
        ...offer("Edit", "edit", canEdit && open),
      ];
    if (r.status !== "adopted" || !canEdit) return [];
    return [
      ...offer("Make it an action", "commit", activeMembers.length > 0 && !writable.dead.has(r.decision_id) && !writable.commitments.some((c) => c.resolution_id === r.id)),
      ...offer("Amend", "amend", !r.superseded_by_id && decisions.length > 0),
    ];
  }

  async function save(v: Record<string, string | null>) {
    if (!editing) return;
    if (editing.to === "draft") await resolutionsApi.create({ decision_id: v.decision_id!, title: v.title!, body: v.body! });
    else {
      const { id, version: expected_version } = editing.was;
      if (editing.to === "edit") await resolutionsApi.edit(id, { expected_version, title: v.title!, body: v.body! });
      else if (editing.to === "vote") await resolutionsApi.vote(id, v.board_member_id!, v.vote as Vote);
      else if (editing.to === "settle") await resolutionsApi.settle(id, v.new_status as "adopted" | "rejected", expected_version);
      else if (editing.to === "commit") await resolutionsApi.commit(id, v.owner_board_member_id!, v.due_date);
      else await resolutionsApi.amend(id, { expected_version, decision_id: v.decision_id!, new_title: v.title!, new_body: v.body! });
    }
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement(FORM[editing.to].done);
  }

  // Of every resolution, not of what the filter leaves.
  const counts = useMemo(() => {
    const c = new Map<ResolutionStatus, number>();
    for (const r of resolutions ?? []) c.set(r.status, (c.get(r.status) ?? 0) + 1);
    return c;
  }, [resolutions]);

  const visible = useMemo(() => {
    if (!resolutions) return null;
    return active.size === 0 ? resolutions : resolutions.filter((r) => active.has(r.status));
  }, [resolutions, active]);

  return (
    <div className="page">
      <PageHeader
        title="Resolutions"
        description="The formal text the board passed, and how each director voted."
        actions={canEdit && decisions.length > 0 && (
          <Button onClick={() => setEditing({ to: "draft" })}>
            Draft resolution
          </Button>
        )}
      />
      <p className="mt-2 text-sm text-muted-foreground">Meridian keeps the record of votes and outcomes. It does not collect signatures or check legal requirements.</p>
      <Said>{announcement}</Said>
      <SeatNotice members={members} />

      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        <StatusFilter statuses={RESOLUTION_STATUSES} label={RESOLUTION_STATUS_LABEL} tone={RESOLUTION_STATUS_TONE} counts={resolutions && counts} active={active} onChange={setActive} />
        {active.size > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setActive(new Set())}>Clear</Button>
        )}
      </div>

      {membersError && !error && (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">
          {loadFailedText("Director names", membersError)}
        </p>
      )}

      {writableError && !error && (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">
          {loadFailedText("What you can change here", writableError)}
        </p>
      )}

      <div className="mt-6">
        {error ? (
          <LoadFailed what="Resolutions" error={error} />
        ) : visible === null ? (
          <ListLoading what="resolutions" />
        ) : visible.length === 0 ? (
          <EmptyList title={active.size > 0 ? "No resolutions match these filters." : "No resolutions yet."}>
            {active.size === 0 && (canEdit ? "Draft one when a decision needs formal wording and a vote." : "They appear here once one is drafted.")}
          </EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((r) => (
                // An amended resolution links to the new version by id.
                <li key={r.id} id={r.id} className={placed}>
                  <ResolutionCard memory={memory} resolution={r} all={resolutions ?? []} members={members} actions={actionsFor(r)} decision={writable?.all.find((d) => d.id === r.decision_id)} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {editing && (
        <RecordDialog
          title={FORM[editing.to].title}
          description={FORM[editing.to].description}
          fields={fieldsFor(editing, writable, activeMembers, voters)}
          about={"was" in editing ? editing.was.title : undefined}
          record={"was" in editing ? editing.was.id : undefined}
          saveLabel={{ draft: "Add draft", vote: "Record vote", settle: "Record outcome", amend: "Add draft", commit: "Add commitment", edit: undefined }[editing.to]}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function fieldsFor(editing: Editing, writable: Writable | null, members: BoardMember[], voters: BoardMember[]): RecordField[] {
  const decisions = writable?.decisions ?? [];
  const mayVote = (m: BoardMember) => m.voting === "voting";
  if (editing.to === "vote")
    return [
      {
        name: "board_member_id", label: "Board member", kind: "select", required: true,
        options: namedApart(voters).map(({ id, label }, i) => ({ id, label: mayVote(voters[i]) ? label : `${label} (only “Recused”)` })),
        value: voters.length === 1 ? voters[0].id : null,
      },
      { name: "vote", label: "Vote", kind: "select", required: true, options: VOTE_ORDER.filter((v) => v === "recused" || voters.some(mayVote)).map((v) => ({ id: v, label: VOTE_LABEL[v] })) },
    ];
  if (editing.to === "settle")
    return [{
      name: "new_status", label: "What did the board decide?", kind: "select", required: true,
      options: [
        ...(writable?.dead.has(editing.was.decision_id) ? [] : [{ id: "adopted", label: "Adopted" }]),
        { id: "rejected", label: "Rejected" },
      ],
    }];
  if (editing.to === "commit")
    return [
      { name: "owner_board_member_id", label: "Owner", kind: "select", required: true, options: namedApart(members) },
      { name: "due_date", label: "Due date", kind: "date" },
    ];
  const was = "was" in editing ? editing.was : null;
  return [
    ...(editing.to === "edit"
      ? []
      : [{
          name: "decision_id", label: "Decision it carries out", kind: "select" as const, required: true,
          value: decisions.some((d) => d.id === was?.decision_id) ? was?.decision_id : null,
          options: toldApart(decisions, (d) => d.title, (d) => DECISION_STATUS_LABEL[d.status].toLowerCase()),
        }]),
    { name: "title", label: "Title", required: true, value: was?.title },
    { name: "body", label: "Text", kind: "long", rows: 8, required: true, value: was?.body },
  ];
}
