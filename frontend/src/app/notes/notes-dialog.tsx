"use client";

import { useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { INTAKE_SENSITIVITIES, SENSITIVITY_HINT, SENSITIVITY_LABEL, type Sensitivity } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import { useKept } from "@/lib/kept";
import type { ApiError } from "@/lib/http";
import type { Meeting } from "@/lib/meetings";
import { NOTES_CLOSED_MEETING_STATUSES, notesApi } from "@/lib/notes";
import { cn } from "@/lib/utils";

export const field = "flex flex-col gap-1.5";
export const label = "text-sm font-medium text-foreground";
/** A select or a textarea that looks like `Input`. */
export const control =
  "h-10 w-full rounded-(--radius-control) border border-border-strong bg-surface-raised px-3 text-sm text-foreground " +
  "transition-colors duration-(--duration-hover) focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
/** A textarea for words that become the record, in the face they will be read in. */
export const writing = "h-auto resize-y py-2.5 font-record text-base leading-relaxed";

/**
 * Files a meeting's notes. Nothing is pre-selected, consent least of all: the text goes to a
 * model, so somebody has to say that the people in the room agreed, and how.
 */
export function NotesDialog({
  meetings,
  meetingId: initialMeetingId = "",
  onAdded,
  onClose,
}: {
  meetings: Meeting[];
  /** Set only where the reader has already chosen the meeting. */
  meetingId?: string;
  onAdded: () => void;
  onClose: () => void;
}) {
  const [meetingId, setMeetingId] = useState(initialMeetingId);
  const { value: title, set: setTitle, forget: forgetTitle } = useKept("notes-title", "");
  const { value: text, set: setText, forget: forgetText } = useKept("notes-text", "");
  const [sensitivity, setSensitivity] = useState("");
  const [consented, setConsented] = useState(false);
  const [consentNote, setConsentNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const needed = [
    meetingId === "" && "meeting",
    title.trim() === "" && "title",
    sensitivity === "" && "who may read them",
    text.trim() === "" && "the notes",
    (!consented || consentNote.trim() === "") && "consent, and how it was given",
  ].filter((n) => n !== false);

  function forget() {
    forgetTitle();
    forgetText();
  }
  function close() {
    forget();
    onClose();
  }

  async function submit() {
    if (needed.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await notesApi.create({
        meeting_id: meetingId,
        title: title.trim(),
        raw_text: text,
        sensitivity: Number(sensitivity) as Sensitivity,
        consent_confirmed: true,
        consent_note: consentNote.trim(),
      });
      forget();
      onAdded();
    } catch (e) {
      setError(asApiError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      needed={needed}
      title="Add meeting notes"
      description="The AI suggests decisions, actions and positions from them. You approve each one before it is recorded."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={needed.length > 0} loading={busy}>
            Add notes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className={field}>
          <label className={label} htmlFor="notes-meeting">Meeting</label>
          <select
            id="notes-meeting"
            className={cn(control, meetingId === "" && "text-muted-foreground")}
            value={meetingId}
            onChange={(e) => setMeetingId(e.target.value)}
          >
            <option value="">Choose a meeting…</option>
            {meetings.filter((m) => !NOTES_CLOSED_MEETING_STATUSES.has(m.status)).map((m) => (
              <option key={m.id} value={m.id}>{m.title}</option>
            ))}
          </select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className={field}>
            <label className={label} htmlFor="notes-title">Title</label>
            <Input id="notes-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className={field}>
            <label className={label} htmlFor="notes-sensitivity">Who may read them</label>
            <select
              id="notes-sensitivity"
              className={cn(control, sensitivity === "" && "text-muted-foreground")}
              value={sensitivity}
              onChange={(e) => setSensitivity(e.target.value)}
            >
              <option value="">Choose who…</option>
              {INTAKE_SENSITIVITIES.map((level) => (
                <option key={level} value={level}>
                  {SENSITIVITY_LABEL[level]}: {SENSITIVITY_HINT[level]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={field}>
          <label className={label} htmlFor="notes-text">Notes or transcript</label>
          <textarea
            id="notes-text"
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={cn(control, writing)}
          />
        </div>

        <label className="flex items-start gap-2.5 text-sm text-foreground">
          <input
            type="checkbox"
            checked={consented}
            onChange={(e) => setConsented(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          The people in this meeting agreed to these notes being kept and read by an AI.
        </label>
        <div className={field}>
          <label className={label} htmlFor="notes-consent">How did they agree?</label>
          <Input
            id="notes-consent"
            value={consentNote}
            onChange={(e) => setConsentNote(e.target.value)}
            placeholder="Asked at the start; everyone said yes"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger-emphasis">
            {serverMessage(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
