import type { BadgeTone } from "@/components/ui/badge";
import { apiGet, apiPatch, apiPost } from "@/lib/http";

/**
 * Meeting minutes — the record of what a meeting actually resolved.
 *
 * Like `decisions.ts` and `packs.ts`, this mirrors a backend contract that
 * EXISTS: `meridian/minutes.py` and migration `0010_board_pack`, merged in
 * PR #33. Field names are snake_case and match the Python dataclass one for one,
 * so wiring this to the real API at P3 is a swap of the `minutesApi` object and
 * nothing else.
 *
 * Where this file and `meridian/minutes.py` disagree, the Python is right.
 *
 * ---------------------------------------------------------------------------
 * MINUTES ARE NOT CLEARANCE-FILTERED, AND THIS FILE MUST NOT PRETEND THEY ARE
 * ---------------------------------------------------------------------------
 *
 * `board_pack_item` is filtered by document sensitivity before it reaches the
 * caller. `minutes` is not. The table has no `sensitivity` column, and no
 * function in `meridian/minutes.py` takes a `clearance` argument — the only
 * scoping is `workspace_id` through RLS.
 *
 * So this surface carries no clearance parameter and shows no access-level
 * notice. Adding either would be a lie in the more dangerous direction: it would
 * tell a reader that the body they are looking at has been filtered for them
 * when nothing filtered it, and would suggest the product enforces a boundary it
 * does not currently enforce.
 *
 * Whether it *should* be filtered is a real question — minutes of a session that
 * discussed compensation or a termination are readable by any workspace member
 * today. That is raised as a backend question, not patched here. The frontend's
 * job is to mirror the contract as it is.
 */

// --- Status ----------------------------------------------------------------

/** `meridian/minutes.py:23-26`. Minutes are draft or final; there is no third state. */
export type MinutesStatus = "draft" | "final";

export const MINUTES_STATUS_LABEL: Record<MinutesStatus, string> = {
  draft: "Draft",
  final: "Final",
};

export const MINUTES_STATUS_TONE: Record<MinutesStatus, BadgeTone> = {
  draft: "warning",
  final: "success",
};

export const MINUTES_STATUSES = Object.keys(MINUTES_STATUS_LABEL) as MinutesStatus[];

/**
 * Meeting statuses that lock minutes against mutation, from
 * `_LOCKED_MEETING_STATUSES` (`meridian/minutes.py:29`).
 *
 * This is very nearly the *inverse* of the board-pack lock set, and the
 * asymmetry is correct rather than an oversight: a pack is prepared before a
 * meeting and freezes when it starts, while minutes are written during or after
 * one and cannot exist before it. `cancelled` is the single status that locks
 * both — a meeting that never happened has neither a valid pre-read nor a record.
 *
 * Declared as a plain string set rather than reusing `MeetingStatus` from
 * `lib/meetings.ts` for the same reason `packs.ts` does: that mock declares
 * `review` and `archived`, which `meridian/meetings.py` has never had, and omits
 * `cancelled`, which it does have. See issue #47.
 */
export const MINUTES_LOCKED_MEETING_STATUSES: ReadonlySet<string> = new Set([
  "draft",
  "scheduled",
  "cancelled",
]);

// --- Read model ------------------------------------------------------------

/** Mirrors the `Minutes` dataclass (`meridian/minutes.py:62-74`). */
export type Minutes = {
  id: string;
  meeting_id: string;
  /** Free text. The domain imposes no structure beyond "not empty". */
  body: string;
  status: MinutesStatus;
  /** Published-artifact lineage. Distinct from `version` — see CONTRIBUTING.md. */
  version_no: number;
  /** Set when this record was replaced; points at its replacement. */
  superseded_by_id: string | null;
  /** Why this version replaced the one before it, when the person who corrected it said. */
  correction_reason: string | null;
  finalised_at: string | null; // ISO
  /** Optimistic-concurrency counter, not a published-version number. */
  version: number;
  created_at: string; // ISO
  updated_at: string; // ISO
  workspace_id: string;
};

// --- Derived helpers -------------------------------------------------------

/**
 * True when the record can still be edited.
 *
 * Mirrors the two guards every mutating operation in `minutes.py` applies: the
 * record must be `draft`, and the parent meeting must not be in a locked status.
 * A hint for disabling controls, not an authorisation check — the server
 * enforces both regardless of what the UI renders.
 */
export function isEditable(minutes: Minutes, meetingStatus: string | undefined): boolean {
  if (minutes.status !== "draft") return false;
  if (meetingStatus === undefined) return false;
  return !MINUTES_LOCKED_MEETING_STATUSES.has(meetingStatus);
}

/**
 * Follows `superseded_by_id` to the record that replaced this one.
 *
 * Returns `null` rather than throwing when the target is absent, matching
 * `supersededBy` in `decisions.ts` and `packs.ts`.
 */
export function supersededBy(minutes: Minutes, all: Minutes[]): Minutes | null {
  if (!minutes.superseded_by_id) return null;
  return all.find((m) => m.id === minutes.superseded_by_id) ?? null;
}

/**
 * The record that currently stands for a meeting, or `null` if it has none.
 *
 * "Stands" means: highest `version_no` that has not been superseded. A meeting
 * can hold several records — a finalised set plus the draft that will replace
 * it — and only one of them is the one a reader should treat as current.
 */
export function current(all: Minutes[], meetingId: string): Minutes | null {
  const forMeeting = all.filter((m) => m.meeting_id === meetingId && !m.superseded_by_id);
  if (forMeeting.length === 0) return null;
  return forMeeting.reduce((best, m) => (m.version_no > best.version_no ? m : best));
}

// --- API client ------------------------------------------------------------

/**
 * Meridian minutes API. Live as of CP-C; the in-memory mock is gone.
 *
 * `meeting_id` is optional: without it, `list` covers the whole workspace. Status is
 * filtered in the browser, because `list_minutes` has no such filter.
 *
 * Still no `clearance` argument, because the domain has none. See the note at the top
 * of this file and issue #49.
 */
export const minutesApi = {
  /** Every version, newest first — the correction trail included. */
  async list(opts?: { meeting_id?: string }): Promise<Minutes[]> {
    return apiGet<Minutes[]>("/minutes", opts);
  },

  /** Which meetings have minutes and where they stand, without the text. */
  async brief(): Promise<Pick<Minutes, "id" | "meeting_id" | "status" | "version_no">[]> {
    return apiGet("/minutes", { brief: "true" });
  },

  /** A proposed text from the meeting's records. It stores nothing; `left_out` counts the restricted records it did not use. */
  async draft(meeting_id: string): Promise<{ body: string; left_out: number }> {
    return apiGet("/minutes/draft", { meeting_id });
  },

  async create(meeting_id: string, body: string): Promise<Minutes> {
    return apiPost<Minutes>("/minutes", { meeting_id, body });
  },

  async edit(id: string, body: string, expected_version: number): Promise<Minutes> {
    return apiPatch<Minutes>(`/minutes/${encodeURIComponent(id)}`, { body, expected_version });
  },

  /** Final minutes cannot be edited, only corrected by a new version. */
  async finalise(id: string, expected_version: number): Promise<Minutes> {
    return apiPost<Minutes>(`/minutes/${encodeURIComponent(id)}/finalise`, { expected_version });
  },

  /** Drafts a corrected version. The final one stays readable and links to it. */
  async correct(id: string, new_body: string, expected_version: number, reason?: string | null): Promise<void> {
    await apiPost(`/minutes/${encodeURIComponent(id)}/supersede`, { new_body, expected_version, reason: reason || undefined });
  },
};
