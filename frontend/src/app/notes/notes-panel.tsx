"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { RecordDialog } from "@/components/record-dialog";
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
import { decisionsApi, type DecisionBrief } from "@/lib/decisions";
import { DocumentLink } from "@/components/ui/document-link";
import { SENSITIVITY_LABEL, documentsApi } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { NOTES_CLOSED_MEETING_STATUSES, notesApi, type MeetingNote, type NoteList, type Suggestion } from "@/lib/notes";
import { formatDate } from "@/lib/utils";
import { NotesDialog } from "./notes-dialog";
import { SuggestionItem } from "./suggestion-item";

const POLL_MS = 5000;

/** Said over the notes, to those who approve and to those who read. */
export const NOTES_LINE = (canEdit: boolean) => `The AI suggests what to record. Nothing is recorded until ${canEdit ? "you approve" : "a founder, an admin or an executive approves"} it.`;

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
  const [decisions, setDecisions] = useState<DecisionBrief[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [writeError, setWriteError] = useState<ApiError | null>(null);
  const [adding, setAdding] = useState<boolean | Meeting>(false);
  const [correcting, setCorrecting] = useState<{ note: MeetingNote; text: string } | null>(null);
  const [announcement, setAnnouncement] = useSaid();

  // On a meeting's own page only that meeting and its decisions are shown.
  const readDecisions = useCallback(() => (meetingId ? decisionsApi.list({ meeting_id: meetingId }) : decisionsApi.brief()), [meetingId]);

  const load = useCallback(
    () =>
      Promise.all([notesApi.list(meetingId), meetingId ? [] : meetingsApi.list(), readDecisions(), boardMembersApi.list()])
        .then(([n, ms, ds, bs]) => {
          setData(n);
          setMeetings(ms);
          setDecisions(ds);
          setMembers(bs);
          setError(null);
        })
        .catch((e) => setError(asApiError(e))),
    [meetingId, readDecisions],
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
      readDecisions().then(setDecisions).catch((e) => setWriteError(asApiError(e)));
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

  async function openCorrection(note: MeetingNote) {
    setWriteError(null);
    try {
      setCorrecting({ note, text: await documentsApi.text(note.document_id) });
    } catch (e) {
      setWriteError(asApiError(e));
    }
  }

  const known = meeting ? [meeting] : meetings;
  const cancelled = new Set(known.filter((m) => m.status === "cancelled").map((m) => m.id));
  const closed = meeting !== undefined && NOTES_CLOSED_MEETING_STATUSES.has(meeting.status);

  // Held, not closed, and nothing written down yet.
  const without = meetings.filter((m) => !NOTES_CLOSED_MEETING_STATUSES.has(m.status) && m.scheduled_start && new Date(m.scheduled_start) <= new Date() && !data?.notes.some((n) => n.meeting_id === m.id));

  return (
    <>
      {heading(canEdit && data && !closed ? (
        <Button variant={meeting ? "secondary" : "primary"} onClick={() => {
          setAdding(true);
          // A meeting's page holds only its own; the form offers any open one, so they are read when it opens.
          if (meeting) meetingsApi.list().then(setMeetings, () => {});
        }}>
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
                {data.withheld}{data.notes.length > 0 && " more"} {data.withheld === 1 ? "set of notes is" : "sets of notes are"} above your clearance.
              </p>
            )}
            {data.notes.length === 0 && (
              <EmptyList title={data.withheld > 0 ? "No meeting notes that you can read." : "No meeting notes yet."}>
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
                closed={NOTES_CLOSED_MEETING_STATUSES.has((meeting ?? meetings.find((m) => m.id === note.meeting_id))?.status ?? "")}
                onDecided={decided}
                onRetry={canEdit ? () => retry(note.id) : undefined}
                onCorrect={canEdit && !cancelled.has(note.meeting_id) ? () => openCorrection(note) : undefined}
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

      {correcting && (
        <RecordDialog
          title="Correct these notes"
          about={correcting.note.title}
          description="The old notes stay on file, with what you approved from them. The AI reads the corrected ones again."
          record={correcting.note.id}
          correcting
          fields={[{ name: "raw_text", label: "Notes or transcript", kind: "long", rows: 12, required: true, value: correcting.text.trim() }]}
          onSave={async (values, reason) => {
            await notesApi.correct(correcting.note.id, { raw_text: values.raw_text!, reason });
            await load();
            setCorrecting(null);
            setAnnouncement("Notes corrected. The AI is reading them again.");
          }}
          onClose={() => setCorrecting(null)}
        />
      )}

      {adding && (
        <NotesDialog
          meetings={meetings.length > 0 || !meeting ? meetings : [meeting]}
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
  closed,
  onDecided,
  onRetry,
  onCorrect,
}: {
  note: MeetingNote;
  meetingTitle?: string;
  decisions: DecisionBrief[];
  members: BoardMember[];
  onDecided: (s: Suggestion) => void;
  closed: boolean;
  onRetry?: () => void;
  onCorrect?: () => void;
}) {
  // Put right in newer notes. Only what somebody decided from these is still of use.
  if (note.corrected_in) {
    return (
      <Card>
        <Entry margin={<><span>{formatDate(note.created_at)}</span><Badge>Corrected</Badge>{meetingTitle && <span className="max-w-full break-words">{meetingTitle}</span>}</>}>
          <h2 className="text-lg leading-snug font-semibold break-words text-muted-foreground"><DocumentLink id={note.document_id}>{note.title}</DocumentLink></h2>
          <p className="mt-1 text-sm text-muted-foreground">Newer notes replaced these. {note.suggestions.length > 0 && "What was decided from them stays:"}</p>
        </Entry>
        {note.suggestions.length > 0 && (
          <ul className="divide-y divide-border border-t border-border">
            {note.suggestions.map((s) => <SuggestionItem key={s.id} suggestion={s} sensitivity={note.sensitivity} decisions={decisions} members={members} onDecided={onDecided} />)}
          </ul>
        )}
      </Card>
    );
  }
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
        actions={onCorrect && <Button size="sm" variant="ghost" onClick={onCorrect} aria-label={`Correct: ${note.title}`}>Correct</Button>}
      >
        <h2 className="text-lg leading-snug font-semibold break-words text-foreground">{note.title}</h2>
        <p className="mt-1 max-w-prose text-sm break-words text-muted-foreground">
          Consent: {note.consent_note}
          {note.consent_recorded_by && ` (recorded by ${note.consent_recorded_by})`}
        </p>
        {note.corrects_id && (
          <p className="mt-1 max-w-prose text-sm break-words text-muted-foreground">Corrected by {note.corrected_by ?? "someone"}: {note.correction_reason}</p>
        )}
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
          <p className="mt-3 text-sm text-muted-foreground">{note.corrects_id ? "The AI found nothing new to suggest." : "The AI found nothing to suggest."}</p>
        )}
      </Entry>
      {note.suggestions.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {note.suggestions.map((s) => (
            <SuggestionItem key={s.id} suggestion={s} sensitivity={note.sensitivity} decisions={decisions} members={members} closed={closed} again={note.corrects_id !== null} onDecided={onDecided} />
          ))}
        </ul>
      )}
    </Card>
  );
}
