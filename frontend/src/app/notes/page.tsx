"use client";

import { useCallback, useEffect, useState } from "react";
import { NotebookPen, Plus } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { decisionsApi, type Decision } from "@/lib/decisions";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { notesApi, type MeetingNote, type NoteList, type Suggestion } from "@/lib/notes";
import { formatDate } from "@/lib/utils";
import { NotesDialog } from "./notes-dialog";
import { SuggestionItem } from "./suggestion-item";

const POLL_MS = 5000;

/** Notes from each meeting, and the review of what the AI suggested from them. */
export default function NotesPage() {
  const canEdit = useCanEdit();
  const [data, setData] = useState<NoteList | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [writeError, setWriteError] = useState<ApiError | null>(null);
  const [adding, setAdding] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(
    () =>
      Promise.all([notesApi.list(), meetingsApi.list(), decisionsApi.list(), boardMembersApi.list()])
        .then(([n, ms, ds, bs]) => {
          setData(n);
          setMeetings(ms);
          setDecisions(ds);
          setMembers(bs);
          setError(null);
        })
        .catch((e) => setError(asApiError(e))),
    [],
  );

  useEffect(() => void load(), [load]);

  // Only the notes, only while the AI is still reading some, and a missed turn is not an error.
  useEffect(() => {
    if (!data?.notes.some((n) => n.status === "pending")) return;
    const again = setTimeout(() => {
      notesApi.list().then(setData).catch(() => setData((d) => d && { ...d }));
    }, POLL_MS);
    return () => clearTimeout(again);
  }, [data]);

  function decided(s: Suggestion) {
    setData((d) => d && {
      ...d,
      notes: d.notes.map((n) =>
        n.id === s.note_id ? { ...n, suggestions: n.suggestions.map((x) => (x.id === s.id ? s : x)) } : n),
    });
    setAnnouncement(s.status === "approved" ? "Recorded." : "Rejected.");
    // Actions and positions attach to a decision, so a new one has to be on offer.
    if (s.status === "approved" && s.kind === "decision") {
      decisionsApi.list().then(setDecisions).catch((e) => setWriteError(asApiError(e)));
    }
  }

  async function retry(id: string) {
    setWriteError(null);
    try {
      await notesApi.retry(id);
      setData(await notesApi.list());
    } catch (e) {
      setWriteError(asApiError(e));
    }
  }

  return (
    <div className="p-8">
      <PageHeader
        title="Meeting notes"
        description="The AI suggests what to record. Nothing is recorded until you approve it."
        icon={<NotebookPen />}
        actions={canEdit && data && (
          <Button onClick={() => setAdding(true)}>
            <Plus />
            Add notes
          </Button>
        )}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>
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
              <Card className="p-10 text-center">
                <p className="text-sm text-muted-foreground">No meeting notes yet.</p>
              </Card>
            )}
            {data.notes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                meetingTitle={meetings.find((m) => m.id === note.meeting_id)?.title}
                decisions={decisions.filter((d) => d.meeting_id === note.meeting_id)}
                members={members}
                onDecided={decided}
                onRetry={canEdit ? () => retry(note.id) : undefined}
              />
            ))}
          </>
        )}
      </div>

      {adding && (
        <NotesDialog
          meetings={meetings}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setAnnouncement("Notes added. The AI is reading them.");
            void load();
          }}
        />
      )}
    </div>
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
      <div className="px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">{note.title}</h2>
            <p className="mt-1 text-xs text-subtle-foreground">
              {meetingTitle ? `${meetingTitle} · ` : ""}{formatDate(note.created_at)} · {SENSITIVITY_LABEL[note.sensitivity]}
            </p>
          </div>
          {waiting > 0 && <Badge tone="warning">{waiting} to review</Badge>}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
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
      </div>
      {note.suggestions.length > 0 && (
        <ul>
          {note.suggestions.map((s) => (
            <SuggestionItem key={s.id} suggestion={s} sensitivity={note.sensitivity} decisions={decisions} members={members} onDecided={onDecided} />
          ))}
        </ul>
      )}
    </Card>
  );
}
