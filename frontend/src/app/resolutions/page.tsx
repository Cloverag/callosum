"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Scale } from "lucide-react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { useCanEdit, useSession } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  RESOLUTION_STATUSES,
  RESOLUTION_STATUS_DOT,
  RESOLUTION_STATUS_LABEL,
  VOTE_LABEL,
  VOTE_ORDER,
  resolutionsApi,
  type Resolution,
  type ResolutionStatus,
  type Vote,
} from "@/lib/resolutions";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { commitmentsApi, type Commitment } from "@/lib/commitments";
import { DECISION_LOCKED_MEETING_STATUSES, decisionsApi, takesWork, type Decision } from "@/lib/decisions";
import { meetingsApi } from "@/lib/meetings";
import { loadFailedText } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { ResolutionCard } from "./resolution-card";

/** What the open form is for, and the resolution it is about. */
type Editing = { to: "draft" } | { to: "edit" | "vote" | "settle" | "amend" | "commit"; was: Resolution };

type Writable = { decisions: Decision[]; dead: Set<string>; commitments: Commitment[] };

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

/**
 * Resolutions — the formal instruments the board passed, and how it voted.
 *
 * The directory is fetched with `active: "all"`, which looks wrong and is
 * not: a director who has since left still cast the votes on record. Fetching only
 * active members would make historic votes render as unresolvable, which reads as
 * data loss rather than as a departure.
 */
export default function ResolutionsPage() {
  const [resolutions, setResolutions] = useState<Resolution[] | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [active, setActive] = useState<Set<ResolutionStatus>>(new Set());
  const [error, setError] = useState<ApiError | null>(null);

  const canEdit = useCanEdit();
  const me = useSession()?.context;
  // Decisions whose meeting still takes changes, and the actions resolutions already became.
  // `null` until loaded: without them nothing here can be offered honestly.
  const [writable, setWritable] = useState<Writable | null>(null);
  const [writableError, setWritableError] = useState<ApiError | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(async () => {
    // A real request can fail; the mock this replaced never could. Without a catch
    // the page would sit on its loading skeleton forever and log an unhandled
    // rejection, which reads as "still loading" rather than "something went wrong".
    //
    // Deliberately NOT `.catch(() => setResolutions([]))`. That renders "no
    // resolutions match these filters" — a statement about the data — when the truth
    // is that we do not know what the data is. Showing an empty state for a failed
    // request is the same class of error as printing an unmeasured number.
    await Promise.all([
      resolutionsApi.list().then(setResolutions).catch((e) => setError(asApiError(e))),
      boardMembersApi.list({ active: "all" }).then(setMembers).catch((e) => setMembersError(asApiError(e))),
      Promise.all([decisionsApi.list(), meetingsApi.list(), commitmentsApi.list()])
        .then(([decisions, meetings, commitments]) => {
          const closed = new Set(meetings.filter((m) => DECISION_LOCKED_MEETING_STATUSES.has(m.status)).map((m) => m.id));
          setWritable({
            decisions: decisions.filter((d) => !closed.has(d.meeting_id) && takesWork(d)),
            // Turned down or replaced: a resolution can no longer carry these out.
            dead: new Set(decisions.filter((d) => !takesWork(d)).map((d) => d.id)),
            commitments,
          });
        })
        .catch((e) => setWritableError(asApiError(e))),
    ]);
  }, []);
  useEffect(() => void load(), [load]);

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

  // Counts come from the unfiltered set, so a chip never reports zero for a status
  // that exists — the count describes the data, not the current view.
  const counts = useMemo(() => {
    const c = new Map<ResolutionStatus, number>();
    for (const r of resolutions ?? []) c.set(r.status, (c.get(r.status) ?? 0) + 1);
    return c;
  }, [resolutions]);

  const visible = useMemo(() => {
    if (!resolutions) return null;
    return active.size === 0 ? resolutions : resolutions.filter((r) => active.has(r.status));
  }, [resolutions, active]);

  function toggle(s: ResolutionStatus) {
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
        title="Resolutions"
        description="The formal instruments the board passed, and how each director voted."
        icon={<Scale />}
        actions={canEdit && decisions.length > 0 && (
          <Button onClick={() => setEditing({ to: "draft" })}>
            <Plus />
            Draft resolution
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>

      {/* Filters. Empty selection means "everything" rather than "nothing" — the
          more useful default, and it makes the cleared state a single click. */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {RESOLUTION_STATUSES.map((s) => {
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
              <span className={cn("size-1.5 rounded-full", RESOLUTION_STATUS_DOT[s])} aria-hidden />
              {RESOLUTION_STATUS_LABEL[s]}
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

      <div className="mt-6 space-y-4">
        {error ? (
          <LoadFailed what="Resolutions" error={error} />
        ) : visible === null ? (
          <ListLoading what="resolutions" />
        ) : visible.length === 0 ? (
          <Card className="p-10 text-center">
            <p className="text-sm text-muted-foreground">
              {active.size > 0 ? "No resolutions match these filters." : "No resolutions yet."}
            </p>
          </Card>
        ) : (
          visible.map((r) => (
            // id anchors the amendment links between cards.
            <div key={r.id} id={r.id} className="scroll-mt-8">
              <ResolutionCard resolution={r} all={resolutions ?? []} members={members} actions={actionsFor(r)} />
            </div>
          ))
        )}
      </div>

      {editing && (
        <RecordDialog
          title={FORM[editing.to].title}
          description={FORM[editing.to].description}
          fields={fieldsFor(editing, writable, activeMembers, voters)}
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
  const people = (list: BoardMember[]) => list.map((m) => ({ id: m.id, label: m.full_name }));
  if (editing.to === "vote")
    return [
      {
        name: "board_member_id", label: "Board member", kind: "select", required: true, options: people(voters),
        value: voters.length === 1 ? voters[0].id : null,
      },
      { name: "vote", label: "Vote", kind: "select", required: true, options: VOTE_ORDER.map((v) => ({ id: v, label: VOTE_LABEL[v] })) },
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
      { name: "owner_board_member_id", label: "Owner", kind: "select", required: true, options: people(members) },
      { name: "due_date", label: "Due date", kind: "date" },
    ];
  const was = "was" in editing ? editing.was : null;
  return [
    ...(editing.to === "edit"
      ? []
      : [{
          name: "decision_id", label: "Decision it carries out", kind: "select" as const, required: true,
          value: decisions.some((d) => d.id === was?.decision_id) ? was?.decision_id : null,
          options: decisions.map((d) => ({ id: d.id, label: d.title })),
        }]),
    { name: "title", label: "Title", required: true, value: was?.title },
    { name: "body", label: "Text", kind: "long", rows: 8, required: true, value: was?.body },
  ];
}
