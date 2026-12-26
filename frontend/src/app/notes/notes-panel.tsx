"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Said, useSaid } from "@/components/ui/said";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useSaved } from "@/lib/saved";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { decisionsApi, type Decision } from "@/lib/decisions";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { NOTES_CLOSED_MEETING_STATUSES, notesApi, type MeetingNote, type NoteList, type Suggestion } from "@/lib/notes";
import { formatDate } from "@/lib/utils";
import { NotesDialog } from "./notes-dialog";
import { SuggestionItem } from "./suggestion-item";

const POLL_MS = 5000;

/**
 * Meeting notes and the review of what the AI suggested from them: every meeting's on the
 * notes page, one meeting's while that meeting is being run.
 */
export function NotesPanel({
  meeting,
  onRecorded,
  heading,
}: {
  meeting?: Meeting;
  onRecorded?: () => void;
  /** Draws the heading around the "Add notes" button, which is null when nothing can be added. */
  heading: (addNotes: ReactNode) => ReactNode;
}) {
  const meetingId = meeting?.id;
  const canEdit = useCanEdit();
  const [data, setData] = useState<NoteList | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [writeError, setWriteError] = useState<ApiError | null>(null);
  const [adding, setAdding] = useState<boolean | Meeting>(false);
  const [announcement, setAnnouncement] = useSaid();

  const load = useCallback(
    () =>
      Promise.all([notesApi.list(meetingId), meetingsApi.list(), decisionsApi.list(), boardMembersApi.list()])
        .then(([n, ms, ds, bs]) => {
          setData(n);
          setMeetings(ms);
          setDecisions(ds);
          setMembers(bs);
          setError(null);
        })
        .catch((e) => setError(asApiError(e))),
    [meetingId],
  );

  useEffect(() => void load(), [load]);
  useSaved(load);

  // Only the notes, only while the AI is still reading some, and a missed turn is not an error.
  useEffect(() => {
    if (!data?.notes.some((n) => n.status === "pending")) return;
    const again = setTimeout(() => {
      notesApi.list(meetingId).then(setData).catch(() => setData((d) => d && { ...d }));
    }, POLL_MS);
    return () => clearTimeout(again);
  }, [data, meetingId]);

  function decided(s: Suggestion) {
    setData((d) => d && {
      ...d,
      notes: d.notes.map((n) =>
        n.id === s.note_id ? { ...n, suggestions: n.suggestions.map((x) => (x.id === s.id ? s : x)) } : n),
    });
    setAnnouncement(s.status === "approved" ? "Recorded." : "Rejected.");
    if (s.status === "approved") onRecorded?.();
    // Actions and positions attach to a decision, so a new one has to be on offer.
    if (s.status === "approved" && s.kind === "decision") {
      decisionsApi.list().then(setDecisions).catch((e) => setWriteError(asApiError(e)));
    }
  }

  async function retry(id: string) {
    setWriteError(null);
    try {
      await notesApi.retry(id);
      setData(await notesApi.list(meetingId));
    } catch (e) {
      setWriteError(asApiError(e));
    }
  }

  const closed = meeting !== undefined && NOTES_CLOSED_MEETING_STATUSES.has(meeting.status);

  // Held, not closed, and nothing written down yet.
  const without = meetings.filter((m) => !NOTES_CLOSED_MEETING_STATUSES.has(m.status) && m.scheduled_start && new Date(m.scheduled_start) <= new Date() && !data?.notes.some((n) => n.meeting_id === m.id));

  return (
    <>
      {heading(canEdit && data && !closed ? (
        <Button variant={meeting ? "secondary" : "primary"} onClick={() => setAdding(true)}>
          Add notes
        </Button>
      ) : null)}
      <Said>{announcement}</Said>
      {writeError && (
        <p role="alert" className="mt-6 text-sm text-danger-emphasis">{serverMessage(writeError)}</p>
      )}

      <div className="mt-6 space-y-4">
        {error ? (
          <LoadFailed what="Meeting notes" error={error} />
        ) : data === null ? (
          <ListLoading what="meeting notes" />
        ) : (
          <>
            {data.withheld > 0 && (
              <p className="text-sm text-muted-foreground">
                {data.withheld} more {data.withheld === 1 ? "set of notes is" : "sets of notes are"} above your clearance.
              </p>
            )}
            {data.notes.length === 0 && (
              <EmptyList title="No meeting notes yet.">
                {canEdit && !closed && "Add your notes or a transcript, and the AI suggests the decisions and actions in it."}
                {canEdit && !closed && !meeting && (
                  <span className="mt-4 block border-t border-border pt-4">
                    <span className="font-medium text-foreground">For example,</span> “Ana will send the forecast by Friday” comes back as a commitment, “Send the forecast”, for Ana,
                    due on Friday, with those words beside it. You approve it, change it or reject it.
                  </span>
                )}
              </EmptyList>
            )}
            {data.notes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                meetingTitle={meeting ? undefined : meetings.find((m) => m.id === note.meeting_id)?.title}
                decisions={decisions.filter((d) => d.meeting_id === note.meeting_id)}
                members={members}
                onDecided={decided}
                onRetry={canEdit ? () => retry(note.id) : undefined}
              />
            ))}
          </>
        )}
      </div>

      {!meeting && canEdit && data && without.length > 0 && (
        <Card className="mt-6">
          <h2 className="px-5 pt-5 pb-3 text-lg font-semibold text-foreground sm:px-6">Meetings without notes</h2>
          <ul className="divide-y divide-border border-t border-border">
            {without.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <Link href={`/meetings/${m.id}`} className="py-0.5 font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{m.title}</Link>
                  <p className="text-sm text-muted-foreground">{formatDate(m.scheduled_start!)}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setAdding(m)} aria-label={`Add notes: ${m.title}`}>Add notes</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {adding && (
        <NotesDialog
          meetings={meetings}
          meetingId={adding === true ? meetingId : adding.id}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setAnnouncement("Notes added. The AI is reading them.");
            void load();
          }}
        />
      )}
    </>
  );
}

function NoteCard({
  note,
  meetingTitle,
  decisions,
  members,
  onDecided,
  onRetry,
}: {
  note: MeetingNote;
  meetingTitle?: string;
  decisions: Decision[];
  members: BoardMember[];
  onDecided: (s: Suggestion) => void;
  onRetry?: () => void;
}) {
  const waiting = note.suggestions.filter((s) => s.status === "pending").length;
  return (
    <Card>
      <Entry
        margin={
          <>
            <span>{formatDate(note.created_at)}</span>
            {waiting > 0 && <Badge tone="warning">{waiting} to review</Badge>}
            <Badge>{SENSITIVITY_LABEL[note.sensitivity]}</Badge>
            {meetingTitle && <span className="max-w-full break-words">{meetingTitle}</span>}
          </>
        }
      >
        <h2 className="text-lg leading-snug font-semibold break-words text-foreground">{note.title}</h2>
        <p className="mt-1 max-w-prose text-sm break-words text-muted-foreground">
          Consent: {note.consent_note}
          {note.consent_recorded_by && ` (recorded by ${note.consent_recorded_by})`}
        </p>
        {note.status === "pending" && (
          <p role="status" className="mt-3 text-sm text-foreground">The AI is reading these notes. This can take a few minutes.</p>
        )}
        {note.status === "failed" && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-sm text-foreground">
              The AI could not read {note.unread_parts} {note.unread_parts === 1 ? "part" : "parts"} of these notes, so suggestions may be missing.
            </p>
            {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button>}
          </div>
        )}
        {note.status === "done" && note.suggestions.length === 0 && (
          <p className="mt-3 text-sm text-muted-foreground">The AI found nothing to suggest.</p>
        )}
      </Entry>
      {note.suggestions.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {note.suggestions.map((s) => (
            <SuggestionItem key={s.id} suggestion={s} sensitivity={note.sensitivity} decisions={decisions} members={members} onDecided={onDecided} />
          ))}
        </ul>
      )}
    </Card>
  );
}
