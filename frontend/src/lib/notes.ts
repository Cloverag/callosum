import { apiGet, apiPost } from "@/lib/http";
import type { Sensitivity } from "@/lib/documents";

/** Meeting notes and what a model suggested from them. Mirrors `meridian/notes.py`. */

export type SuggestionKind = "decision" | "action" | "position";

export const KIND_LABEL: Record<SuggestionKind, string> = {
  decision: "Decision",
  action: "Action",
  position: "Position",
};

export type Suggestion = {
  id: string;
  note_id: string;
  kind: SuggestionKind;
  suggested_text: string;
  /** Who the notes name, as they spell it. A hint, never an owner. */
  person: string | null;
  stance: "SUPPORTED" | "OPPOSED" | null;
  quote: string;
  start_char: number;
  end_char: number;
  status: "pending" | "approved" | "rejected";
  final_text: string | null;
  reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  result_id: string | null;
};

export type MeetingNote = {
  id: string;
  meeting_id: string;
  document_id: string;
  title: string;
  sensitivity: Sensitivity;
  consent_note: string;
  consent_recorded_by: string | null;
  created_at: string;
  status: "pending" | "done" | "failed";
  /** Parts no model has read. Above zero, the suggestions are incomplete. */
  unread_parts: number;
  suggestions: Suggestion[];
  /** The notes these put right, by whom and why. All `null` for notes that correct nothing. */
  corrects_id: string | null;
  corrected_by: string | null;
  correction_reason: string | null;
  /** The notes that put these right. What was decided from these stays; nothing more can be. */
  corrected_in: string | null;
};

export type NoteList = { notes: MeetingNote[]; withheld: number };

export type NotesCreate = {
  meeting_id: string;
  title: string;
  raw_text: string;
  sensitivity: Sensitivity;
  consent_confirmed: true;
  consent_note: string;
};

export type SuggestionApprove = {
  text: string;
  decision_id?: string;
  board_member_id?: string;
  /** Sent for every action. `null` says there is no due date; the server refuses silence. */
  due_date?: string | null;
  stance?: "SUPPORTED" | "OPPOSED";
};

/** The server refuses notes for these (`meridian/notes.py`), so the form does not offer them. */
export const NOTES_CLOSED_MEETING_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled"]);

export const notesApi = {
  /** Every meeting's notes, or one meeting's. `withheld` counts the same scope. */
  list: (meetingId?: string) => apiGet<NoteList>("/notes", { meeting_id: meetingId }),
  create: (body: NotesCreate) => apiPost<{ id: string }>("/notes", body),
  /** Files corrected notes in place of these. The answer is the id of the new ones. */
  correct: (id: string, body: { raw_text: string; reason: string }) =>
    apiPost<{ id: string }>(`/notes/${encodeURIComponent(id)}/correct`, body),
  retry: (id: string) => apiPost<void>(`/notes/${encodeURIComponent(id)}/retry`),
  approve: (id: string, body: SuggestionApprove) =>
    apiPost<Suggestion>(`/notes/suggestions/${encodeURIComponent(id)}/approve`, body),
  reject: (id: string, reason: string | null) =>
    apiPost<Suggestion>(`/notes/suggestions/${encodeURIComponent(id)}/reject`, { reason }),
};
