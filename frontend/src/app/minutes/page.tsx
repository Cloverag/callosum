"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, ScrollText } from "lucide-react";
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
  MINUTES_LOCKED_MEETING_STATUSES,
  MINUTES_STATUSES,
  MINUTES_STATUS_DOT,
  MINUTES_STATUS_LABEL,
  current,
  isEditable,
  minutesApi,
  type Minutes,
  type MinutesStatus,
} from "@/lib/minutes";
import { byMeetingOrder, meetingsApi, type Meeting } from "@/lib/meetings";

import { MinutesCard } from "./minutes-card";

/**
 * Minutes — the record of what each meeting resolved.
 *
 * Note what this page does not have: a clearance switch. `/packs` filters by the
 * caller's clearance server-side; `list_minutes` takes no clearance at all, so
 * offering any such control here would imply a filter that does not exist. The
 * absence is the honest mirror of the contract — see issue #49.
 *
 * The status chips filter in the browser, over minutes already returned. That is
 * presentation, not a query, and emphatically not a security filter.
 */
/** What the open form is for, and the record it is about. */
type Editing = { to: "write" } | { to: "edit" | "finalise" | "correct"; was: Minutes };

const FORM = {
  write: { title: "Write minutes", description: "Saved as a draft. Everyone in this workspace can read minutes.", done: "Draft saved." },
  edit: { title: "Edit the draft", description: "Everyone in this workspace can read minutes.", done: "Draft saved." },
  finalise: {
    title: "Finalise these minutes?",
    description: "They become the record of the meeting. After this they can only be corrected by a new version.",
    done: "Minutes finalised.",
  },
  correct: {
    title: "Correct these minutes",
    description: "This drafts a new version. The final one stays readable and links to it.",
    done: "Corrected version drafted.",
  },
};

export default function MinutesPage() {
  const [minutes, setMinutes] = useState<Minutes[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [active, setActive] = useState<Set<MinutesStatus>>(new Set());

  const canEdit = useCanEdit();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(() =>
    Promise.all([meetingsApi.list(), minutesApi.list()])
      .then(([ms, all]) => {
        setMeetings(ms);
        setMinutes(byMeetingOrder(all, ms));
      })
      // Deliberately NOT `.catch(() => setMinutes([]))`, which is what this was. That
      // renders "No minutes match these filters" — a confident statement about the
      // data — when the truth is that we do not know what the data is. A failed
      // request is not an empty result.
      .catch((e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load]);

  async function save({ meeting_id, body }: Record<string, string | null>) {
    if (!editing) return;
    if (editing.to === "write") await minutesApi.create(meeting_id!, body!);
    else {
      const { id, version } = editing.was;
      if (editing.to === "edit") await minutesApi.edit(id, body!, version);
      else if (editing.to === "correct") await minutesApi.correct(id, body!, version);
      else await minutesApi.finalise(id, version);
    }
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement(FORM[editing.to].done);
  }

  const meetingStatus = (id: string) => meetings?.find((m) => m.id === id)?.status;
  // Minutes can be written once a meeting has started, and a meeting that has some is corrected instead.
  const unwritten = (meetings ?? []).filter(
    (m) => !MINUTES_LOCKED_MEETING_STATUSES.has(m.status) && !current(minutes ?? [], m.id),
  );

  const meetingTitle = useMemo(() => {
    const byId = new Map((meetings ?? []).map((m) => [m.id, m.title]));
    return (id: string) => byId.get(id);
  }, [meetings]);

  // Counts come from the unfiltered set, so a filter chip never reports zero for
  // a status that exists — the count describes the data, not the current view.
  const counts = useMemo(() => {
    const c = new Map<MinutesStatus, number>();
    for (const m of minutes ?? []) c.set(m.status, (c.get(m.status) ?? 0) + 1);
    return c;
  }, [minutes]);

  const visible = useMemo(() => {
    if (!minutes) return null;
    return active.size === 0 ? minutes : minutes.filter((m) => active.has(m.status));
  }, [minutes, active]);

  function toggle(s: MinutesStatus) {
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
        title="Minutes"
        description="What each meeting resolved, and every correction since."
        icon={<ScrollText />}
        actions={canEdit && unwritten.length > 0 && (
          <Button onClick={() => setEditing({ to: "write" })}>
            <Plus />
            Write minutes
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>

      {/* Filters. Empty selection means "everything" rather than "nothing" — the
          more useful default, and it makes the cleared state a single click. */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {MINUTES_STATUSES.map((s) => {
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
              <span className={cn("size-1.5 rounded-full", MINUTES_STATUS_DOT[s])} aria-hidden />
              {MINUTES_STATUS_LABEL[s]}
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

      <div className="mt-6 space-y-4">
        {error ? (
          <LoadFailed what="Minutes" error={error} />
        ) : visible === null ? (
          <ListLoading what="minutes" />
        ) : visible.length === 0 ? (
          <Card className="p-10 text-center">
            <p className="text-sm text-muted-foreground">
              {active.size > 0 ? "No minutes match these filters." : "No minutes yet."}
            </p>
          </Card>
        ) : (
          visible.map((m) => (
            // id anchors the correction links between cards.
            <div key={m.id} id={m.id} className="scroll-mt-8">
              <MinutesCard
                minutes={m}
                all={minutes ?? []}
                meetingTitle={meetingTitle(m.meeting_id)}
                {...(canEdit && isEditable(m, meetingStatus(m.meeting_id)) && {
                  onEdit: () => setEditing({ to: "edit", was: m }),
                  onFinalise: () => setEditing({ to: "finalise", was: m }),
                })}
                onCorrect={
                  canEdit && m.status === "final" && !m.superseded_by_id && meetingStatus(m.meeting_id) !== "cancelled"
                    ? () => setEditing({ to: "correct", was: m })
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
          saveLabel={editing.to === "finalise" ? "Finalise" : undefined}
          fields={[
            ...(editing.to === "write"
              ? [{ name: "meeting_id", label: "Meeting", kind: "select" as const, required: true, options: unwritten.map((m) => ({ id: m.id, label: m.title })) }]
              : []),
            ...(editing.to === "finalise"
              ? []
              : [{ name: "body", label: "Minutes", kind: "long" as const, rows: 14, required: true, value: "was" in editing ? editing.was.body : null }]),
          ]}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
