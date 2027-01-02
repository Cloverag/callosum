"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { placed, usePlace } from "@/lib/use-place";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useFilter } from "@/lib/use-filter";
import { useSaved } from "@/lib/saved";
import { StatusFilter } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import {
  MINUTES_LOCKED_MEETING_STATUSES,
  MINUTES_STATUSES,
  MINUTES_STATUS_TONE,
  MINUTES_STATUS_LABEL,
  current,
  isEditable,
  minutesApi,
  type Minutes,
  type MinutesStatus,
} from "@/lib/minutes";
import { decisionsApi, type Decision } from "@/lib/decisions";
import { byMeetingOrder, isPast, meetingsApi, type Meeting } from "@/lib/meetings";
import { formatDate } from "@/lib/utils";
import { useMemory } from "@/lib/use-memory";
import { MinutesCard } from "./minutes-card";

// Minutes have no access level of their own: everyone here can read them, and the page says so (#49).

/** What the open form is for, and the record it is about. */
type Editing = { to: "write"; meeting?: string } | { to: "edit" | "finalise" | "correct"; was: Minutes };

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
  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [active, setActive] = useFilter(MINUTES_STATUSES);

  const canEdit = useCanEdit();
  const memory = useMemory();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [announcement, setAnnouncement] = useSaid();

  const load = useCallback(() =>
    Promise.all([meetingsApi.list(), minutesApi.list(), decisionsApi.list().catch(() => null)])
      .then(([ms, all, made]) => {
        setDecisions(made);
        setMeetings(ms);
        setMinutes(byMeetingOrder(all, ms));
      })
      // A failed request is not an empty list.
      .catch((e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load]);
  useSaved(load);
  usePlace(minutes !== null);

  async function draftFrom({ meeting_id }: Record<string, string>) {
    const { body, left_out } = await minutesApi.draft(meeting_id);
    const out = left_out === 1 ? "1 restricted record was" : `${left_out} restricted records were`;
    return {
      value: body,
      note: `Drafted from the meeting's records (${meetings?.find((m) => m.id === meeting_id)?.title ?? "this meeting"}). Check it before you save.${left_out > 0 ? ` ${out} left out, because everyone here can read minutes.` : ""}`,
    };
  }

  async function save({ meeting_id, body, reason }: Record<string, string | null>) {
    if (!editing) return;
    if (editing.to === "write") await minutesApi.create(meeting_id!, body!);
    else {
      const { id, version } = editing.was;
      if (editing.to === "edit") await minutesApi.edit(id, body!, version);
      else if (editing.to === "correct") await minutesApi.correct(id, body!, version, reason);
      else await minutesApi.finalise(id, version);
    }
    await load(); // before the form closes, or the next click sends a version that is gone
    setEditing(null);
    setAnnouncement(FORM[editing.to].done);
  }

  const meetingOf = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, m])), [meetings]);
  // Minutes can be written once a meeting has started, and a meeting that has some is corrected instead.
  const unwritten = (meetings ?? []).filter(
    (m) => !MINUTES_LOCKED_MEETING_STATUSES.has(m.status) && !current(minutes ?? [], m.id),
  );

  const unclosed = (meetings ?? []).filter((m) => isPast(m) && !current(minutes ?? [], m.id));

  // Of all the minutes, not of what the filter leaves.
  const counts = useMemo(() => {
    const c = new Map<MinutesStatus, number>();
    for (const m of minutes ?? []) c.set(m.status, (c.get(m.status) ?? 0) + 1);
    return c;
  }, [minutes]);

  const visible = useMemo(() => {
    if (!minutes) return null;
    return active.size === 0 ? minutes : minutes.filter((m) => active.has(m.status));
  }, [minutes, active]);

  return (
    <div className="page">
      <PageHeader
        title="Minutes"
        description="What each meeting resolved, and every correction since."
        actions={canEdit && unwritten.length > 0 && (
          <Button onClick={() => setEditing({ to: "write" })}>
            Write minutes
          </Button>
        )}
      />
      <Said>{announcement}</Said>

      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        <StatusFilter statuses={MINUTES_STATUSES} label={MINUTES_STATUS_LABEL} tone={MINUTES_STATUS_TONE} counts={minutes && counts} active={active} onChange={setActive} />
        {active.size > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setActive(new Set())}>Clear</Button>
        )}
      </div>

      <div className="mt-6">
        {error ? (
          <LoadFailed what="Minutes" error={error} />
        ) : visible === null ? (
          <ListLoading what="minutes" />
        ) : visible.length === 0 ? (
          <EmptyList title={active.size > 0 ? "No minutes match these filters." : "No minutes yet."}>
            {active.size === 0 && (canEdit ? "Write them once a meeting has started, then finalise them." : "They appear here once a meeting has some.")}
          </EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((m) => {
                const meeting = meetingOf.get(m.meeting_id);
                return (
                  // Corrected minutes link to the new version by id.
                  <li key={m.id} id={m.id} className={placed}>
                    <MinutesCard
                      minutes={m}
                      all={minutes ?? []}
                      memory={memory}
                      decided={decisions && decisions.filter((d) => d.meeting_id === m.meeting_id)}
                      meetingTitle={meeting?.title}
                      meetingDate={meeting?.scheduled_start}
                      {...(canEdit && isEditable(m, meeting?.status) && {
                        onEdit: () => setEditing({ to: "edit", was: m }),
                        onFinalise: () => setEditing({ to: "finalise", was: m }),
                      })}
                      onCorrect={
                        canEdit && m.status === "final" && !m.superseded_by_id && meeting?.status !== "cancelled"
                          ? () => setEditing({ to: "correct", was: m })
                          : undefined
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>

      {minutes && active.size === 0 && unwritten.length + unclosed.length > 0 && (
        <Card className="mt-6">
          <h2 className="px-5 pt-5 pb-3 text-lg font-semibold text-foreground sm:px-6">Meetings without minutes</h2>
          <ul className="divide-y divide-border border-t border-border">
            {[...unclosed, ...unwritten].map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <Link href={`/meetings/${m.id}`} className="py-0.5 font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{m.title}</Link>
                  <p className="text-sm text-muted-foreground">{m.scheduled_start ? formatDate(m.scheduled_start) : "No date"}{isPast(m) && ". It was never closed, and minutes come after that."}</p>
                </div>
                {canEdit && isPast(m) && <Link href={`/meetings/${m.id}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>Close the meeting</Link>}
                {canEdit && !isPast(m) && <Button size="sm" variant="secondary" onClick={() => setEditing({ to: "write", meeting: m.id })} aria-label={`Write minutes: ${m.title}`}>Write minutes</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editing && (
        <RecordDialog
          title={FORM[editing.to].title}
          record={"was" in editing ? editing.was.id : undefined}
          description={FORM[editing.to].description}
          saveLabel={editing.to === "finalise" ? "Finalise" : undefined}
          mustChange={editing.to === "edit" || editing.to === "correct"}
          fields={[
            ...(editing.to === "write"
              ? [{ name: "meeting_id", label: "Meeting", kind: "select" as const, required: true, value: editing.meeting, options: unwritten.map((m) => ({ id: m.id, label: m.title })) }]
              : []),
            ...(editing.to === "finalise"
              ? []
              : [{
                  name: "body", label: "Minutes", kind: "long" as const, rows: 14, required: true, value: "was" in editing ? editing.was.body : null,
                  ...(editing.to === "write" && { fill: { label: "Draft from the meeting's records", needs: "meeting_id", read: draftFrom } }),
                }]),
            ...(editing.to === "correct"
              ? [{ name: "reason", label: "Why are you correcting it?", kind: "long" as const, rows: 2, maxLength: 1000, aside: true, hint: "Shown with the new version." }]
              : []),
          ]}
          onSave={save}
          onStale={load}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
