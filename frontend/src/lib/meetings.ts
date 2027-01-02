import type { BadgeTone } from "@/components/ui/badge";
import { apiDeleteReturning, apiGet, apiGetOrNull, apiPatch, apiPost } from "@/lib/http";
import type { RecordHistory } from "@/lib/corrections";
import type { Document } from "@/lib/documents";
import { readableTitle } from "@/lib/utils";

/**
 * `meridian/meetings.py:31-35`. **These are the only five states the domain has.**
 *
 * This type previously declared `review` and `archived` — taken from the PRD's prose
 * lifecycle — and omitted `cancelled`, which the domain does have. Neither phantom
 * status was reachable: `transition_status` would reject both, so a meeting could
 * never arrive in one, and the labels and tones for them were styling for a state
 * that could not occur.
 *
 * The missing `cancelled` was the sharper half. Board packs lock on
 * `{in_progress, completed, cancelled}` and minutes on `{draft, scheduled, cancelled}`;
 * anything deriving a lock rule from this type would have omitted it and concluded a
 * cancelled meeting's pack was still editable. `packs.ts` and `minutes.ts` avoided
 * that by declaring their own lock sets against the backend rather than binding to
 * this type — a workaround that is no longer needed, though their tests still pin the
 * values independently, which is the safer place for that assertion to live.
 *
 * Closes #47.
 */
export type MeetingStatus =
  | "draft"
  | "scheduled"
  | "in_progress"
  | "completed"
  | "cancelled";

export const MEETING_STATUS_LABEL: Record<MeetingStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const MEETING_STATUS_TONE: Record<MeetingStatus, BadgeTone> = {
  draft: "neutral",
  scheduled: "open",
  in_progress: "accent",
  completed: "success",
  // Neutral rather than danger: a cancelled meeting is a closed record, not a
  // failure, and colouring it as an error would misreport a routine outcome.
  cancelled: "neutral",
};

/** Its day has gone by, and nobody closed it. */
export const isPast = (m: Meeting) => m.status === "scheduled" && isScheduled(m) && new Date(m.scheduled_end) < new Date();

/** What a list says about a meeting. One whose day has gone by was never closed, and "Scheduled" would be wrong. */
export function meetingState(m: Meeting): { label: string; tone: BadgeTone } {
  return isPast(m) ? { label: "Not closed", tone: "warning" } : { label: MEETING_STATUS_LABEL[m.status], tone: MEETING_STATUS_TONE[m.status] };
}

/** How a meeting stands, for a filter: `meetingState` in a word that can be counted. */
export const meetingStanding = (m: Meeting) => (isPast(m) ? "past" : m.status);
export type MeetingStanding = ReturnType<typeof meetingStanding>;

export const MEETING_STATUSES = Object.keys(MEETING_STATUS_LABEL) as MeetingStatus[];

/**
 * Mirrors `meridian/meetings.py`. **Three fields the mock carried are gone**, because
 * the domain has never had them: `objectives`, `sensitivity`, and `agenda`.
 *
 * `agenda` was the consequential one — agenda items are their own aggregate (CP2),
 * and embedding them here let two surfaces render an agenda with nothing to fetch it
 * from. They now use `lib/agenda.ts`.
 *
 * `sensitivity` is not merely missing, it is wrong in principle: clearance is a
 * property of a membership, not of a meeting. A "Clearance Level N" stat on a meeting
 * asserted something this system does not model.
 */
export type Meeting = {
  id: string;
  title: string;
  status: MeetingStatus;
  /**
   * ISO, or **null** — a `draft` meeting has no window until it is scheduled.
   * The mock declared these as required `start`/`end`; the domain calls them
   * `scheduled_start`/`scheduled_end` and allows both to be absent, so anything
   * doing `new Date(m.start)` on a draft was building an Invalid Date.
   */
  scheduled_start: string | null;
  scheduled_end: string | null;
  location: string | null;
  workspace_id: string;
  /** Optimistic-concurrency counter. */
  version: number;
  created_by: string | null;
  created_at: string; // ISO
  updated_at: string; // ISO
  importance: string;
};

// In-memory mock store, dated around the current demo month (July 2026).

// --- Derived helpers -------------------------------------------------------

/** A meeting with a concrete window — the only kind a calendar can place. */
/**
 * A meeting's source material, as one caller may see it.
 *
 * `withheld` is the number of assigned documents above this caller's clearance. It is a
 * COUNT and never anything more — no title, no id, no date, no doc_type, no position.
 *
 * It is disclosed rather than erased because this list claims to be *the material for
 * this meeting* (ADR-018). A director preparing from a list that silently dropped two
 * contracts walks into the room believing they are prepared, which is the same harm the
 * document version chain exists to prevent. Render it; a non-zero value is not an error
 * state and must not be styled as one.
 */
export type MeetingMaterial = {
  documents: Document[];
  withheld: number;
};

/** Mirrors `meridian/attendance.py`. */
export type Attendance = "in_person" | "remote" | "absent";

export const ATTENDANCE_LABEL: Record<Attendance, string> = { in_person: "In the room", remote: "Online", absent: "Absent" };

export type Attendee = {
  id: string;
  meeting_id: string;
  /** `null` for a guest. */
  board_member_id: string | null;
  name: string;
  attendance: Attendance;
  /** Above 1, it has been corrected. */
  version: number;
  recorded_by: string | null;
  recorded_at: string; // ISO
};

export type ScheduledMeeting = Meeting & {
  scheduled_start: string;
  scheduled_end: string;
};

/**
 * Narrows to meetings that have a window.
 *
 * A `draft` has none, and the calendar cannot render a date it does not have. This is
 * a type guard rather than a filter helper so the compiler stops anyone reading
 * `scheduled_start` without asking first — which is exactly what the old required
 * `start` field let them do.
 */
export function isScheduled(m: Meeting): m is ScheduledMeeting {
  return m.scheduled_start !== null && m.scheduled_end !== null;
}

/** Only the meetings a calendar can place, in the server's order. */
export function scheduledOnly(meetings: Meeting[]): ScheduledMeeting[] {
  return meetings.filter(isScheduled);
}

// --- API client ------------------------------------------------------------

/**
 * Meridian meetings API. Live as of CP-C; the in-memory mock is gone.
 *
 * `list` returns undated drafts too. Hiding them here would make the meetings list
 * disagree with the database to suit the calendar — the calendar narrows with
 * `scheduledOnly()` instead, at the point where the constraint actually applies.
 */
/** Sorts records into the order of their meetings, keeping each meeting's own order. */
export function byMeetingOrder<T extends { meeting_id: string }>(records: T[], meetings: Meeting[]): T[] {
  const order = new Map(meetings.map((m, i) => [m.id, i]));
  return records.sort((a, b) => (order.get(a.meeting_id) ?? 0) - (order.get(b.meeting_id) ?? 0));
}

/** The same names as in the list of documents. */
const readable = (m: MeetingMaterial): MeetingMaterial => ({ ...m, documents: m.documents.map((d) => ({ ...d, title: readableTitle(d.title) })) });

export const meetingsApi = {
  async list(opts?: { status?: MeetingStatus }): Promise<Meeting[]> {
    return apiGet<Meeting[]>("/meetings", { status: opts?.status });
  },

  async get(id: string): Promise<Meeting | null> {
    return apiGetOrNull<Meeting>(`/meetings/${encodeURIComponent(id)}`);
  },

  /**
   * Creates a `draft`. The API sets `created_by` from the session — there is no
   * parameter for it here because there is no parameter for it there (ADR-013).
   */
  async create(input: MeetingCreate): Promise<Meeting> {
    return apiPost<Meeting>("/meetings", input);
  },

  /**
   * Updates only the fields present in `changes`.
   *
   * **Send what changed, not the whole form.** The API distinguishes an omitted field
   * from an explicit `null`: omitted leaves the value alone, `null` clears it. Passing
   * a form's entire state would send `null` for every empty input and wipe fields the
   * user never touched. `changesBetween()` below exists so no surface has to remember.
   */
  async update(id: string, expectedVersion: number, changes: MeetingChanges): Promise<Meeting> {
    return apiPatch<Meeting>(`/meetings/${encodeURIComponent(id)}`, {
      expected_version: expectedVersion,
      ...changes,
    });
  },

  /**
   * Material assigned to this meeting: what the caller may read, and how many they
   * may not (ADR-018). `withheld` is a count and carries nothing else.
   */
  async material(id: string): Promise<MeetingMaterial> {
    return readable(await apiGet<MeetingMaterial>(`/meetings/${encodeURIComponent(id)}/material`));
  },

  /**
   * Assigns a document as material and returns the updated list.
   *
   * A document the caller cannot read answers 404, not 403, and so does a meeting they
   * cannot see — deliberately indistinguishable, so this is not a way to probe what the
   * workspace holds. Surface the message; do not try to explain which half failed.
   */
  async assignMaterial(id: string, documentId: string): Promise<MeetingMaterial> {
    return readable(await apiPost<MeetingMaterial>(`/meetings/${encodeURIComponent(id)}/material`, { document_id: documentId }));
  },

  /** Removes material and returns what remains. Not assigned, or not readable, is a 404. */
  async unassignMaterial(id: string, documentId: string): Promise<MeetingMaterial> {
    return readable(await apiDeleteReturning<MeetingMaterial>(`/meetings/${encodeURIComponent(id)}/material/${encodeURIComponent(documentId)}`));
  },

  /** Who was there, as somebody recorded it. A missing name means nobody has said. */
  attendees: (id: string) => apiGet<Attendee[]>(`/meetings/${encodeURIComponent(id)}/attendees`),

  recordAttendee: (id: string, body: { attendance: Attendance } & ({ board_member_id: string } | { guest_name: string })) =>
    apiPost<Attendee>(`/meetings/${encodeURIComponent(id)}/attendees`, body),

  correctAttendee: (id: string, was: Attendee, changes: { reason: string; attendance?: string | null; guest_name?: string | null }) =>
    apiPatch<Attendee>(`/meetings/${encodeURIComponent(id)}/attendees/${encodeURIComponent(was.id)}`, { expected_version: was.version, ...changes }),

  attendeeHistory: (id: string, attendeeId: string) =>
    apiGet<RecordHistory>(`/meetings/${encodeURIComponent(id)}/attendees/${encodeURIComponent(attendeeId)}/history`),

  /** Moves a meeting through its lifecycle. An illegal move is a 409, not a 422. */
  async transition(id: string, newStatus: MeetingStatus, expectedVersion: number): Promise<Meeting> {
    return apiPost<Meeting>(`/meetings/${encodeURIComponent(id)}/transition`, {
      new_status: newStatus,
      expected_version: expectedVersion,
    });
  },
};

/** The fields `POST /api/meetings` accepts. `status` and `created_by` are not among them. */
export type MeetingCreate = {
  title: string;
  scheduled_start?: string | null;
  scheduled_end?: string | null;
  location?: string | null;
};

/** The patchable fields. Absent means "leave alone"; `null` means "clear". */
export type MeetingChanges = {
  title?: string;
  scheduled_start?: string | null;
  scheduled_end?: string | null;
  location?: string | null;
};

/**
 * The minimal patch that turns `before` into `after`.
 *
 * Exists because the tri-state is easy to get wrong in exactly one direction: a
 * surface that sends its whole form state clears every field the user left empty. This
 * compares field by field and emits only what actually differs, so an untouched
 * `location` is absent from the request rather than present as `null`.
 *
 * `title` is never emitted as `null` — it is `NOT NULL` in the schema, so an empty
 * title is a validation error for the form to catch, not a clear instruction.
 */
const sameMoment = (a: string | null, b: string | null) => a === b || (a !== null && b !== null && Date.parse(a) === Date.parse(b));

export function changesBetween(before: Meeting, after: MeetingChanges): MeetingChanges {
  const changes: MeetingChanges = {};
  if (after.title !== undefined && after.title !== before.title) changes.title = after.title;
  if (after.scheduled_start !== undefined && !sameMoment(after.scheduled_start, before.scheduled_start)) {
    changes.scheduled_start = after.scheduled_start;
  }
  if (after.scheduled_end !== undefined && !sameMoment(after.scheduled_end, before.scheduled_end)) {
    changes.scheduled_end = after.scheduled_end;
  }
  if (after.location !== undefined && after.location !== before.location) {
    changes.location = after.location;
  }
  return changes;
}
