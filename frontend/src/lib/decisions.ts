import type { Sensitivity } from "@/lib/documents";
import type { BadgeTone } from "@/components/ui/badge";

/**
 * Decisions and director stances.
 *
 * Unlike the other mocks in this directory, this file mirrors a backend contract
 * that EXISTS: `meridian/decisions.py` and migration `0009_decision`, merged in
 * PR #22 with 20 integration tests behind it. Field names are snake_case and
 * match the Python dataclasses one for one, so wiring this to the real API at P3
 * is a swap of the `decisionsApi` object and nothing else.
 *
 * Where this file and `meridian/decisions.py` disagree, the Python is right.
 * Do not add a status, a stance, or a transition here that the backend cannot
 * produce — the dashboard previously carried a `"pending"` decision status that
 * has never existed in the domain, which is how a mock stops being a preview of
 * the product and starts being fiction about it.
 */

// --- Status ----------------------------------------------------------------

/** `meridian/decisions.py:25-29`. There is no "pending"; a new decision is `proposed`. */
import { apiGet, apiPatch, apiPost } from "@/lib/http";
import type { RecordHistory } from "@/lib/corrections";

export type DecisionStatus =
  | "proposed"
  | "approved"
  | "rejected"
  | "superseded"
  | "deferred";

export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  proposed: "Proposed",
  approved: "Approved",
  rejected: "Rejected",
  superseded: "Superseded",
  deferred: "Deferred",
};

export const DECISION_STATUS_TONE: Record<DecisionStatus, BadgeTone> = {
  proposed: "info",
  approved: "success",
  rejected: "danger",
  superseded: "neutral",
  deferred: "warning",
};

export const DECISION_STATUS_DOT: Record<DecisionStatus, string> = {
  proposed: "bg-info",
  approved: "bg-success",
  rejected: "bg-danger",
  superseded: "bg-subtle-foreground",
  deferred: "bg-warning",
};

export const DECISION_STATUSES = Object.keys(DECISION_STATUS_LABEL) as DecisionStatus[];

/**
 * The domain state machine, copied from `_ALLOWED_TRANSITIONS`.
 *
 * Four of the five states are terminal. `approved` is terminal here because its
 * only exit is `supersede_decision()`, which creates a *new* decision rather than
 * mutating this one — that is what keeps an approved decision immutable.
 *
 * `deferred` is terminal by design (owner decision, 2026-07-27): a deferred motion
 * closes as deferred, and re-examination creates a new motion referencing it, so
 * the minutes and voting record of the meeting that deferred it stay intact.
 */
export const DECISION_TRANSITIONS: Record<DecisionStatus, DecisionStatus[]> = {
  proposed: ["approved", "rejected", "deferred"],
  approved: [],
  rejected: [],
  superseded: [],
  deferred: [],
};

/** Work can be added to a decision unless the board turned it down or replaced it. */
export const takesWork = (d: Decision) => d.status !== "rejected" && d.status !== "superseded";

/** True when the only way forward is a new decision record. */
export function isTerminal(status: DecisionStatus): boolean {
  return DECISION_TRANSITIONS[status].length === 0;
}

// --- Stances ---------------------------------------------------------------

/** `meridian/decisions.py:41-46`. Uppercase in the domain; do not lowercase them. */
export type Stance = "SUPPORTED" | "OPPOSED" | "APPROVED" | "REQUESTED";

export const STANCE_LABEL: Record<Stance, string> = {
  SUPPORTED: "Supported",
  OPPOSED: "Opposed",
  APPROVED: "Approved",
  REQUESTED: "Requested changes",
};

export const STANCE_TONE: Record<Stance, BadgeTone> = {
  SUPPORTED: "success",
  OPPOSED: "danger",
  APPROVED: "accent",
  REQUESTED: "warning",
};

/**
 * Display order for a stance breakdown. Deliberately not alphabetical: this reads
 * as a spectrum from assent to dissent, so the shape of a board's position is
 * legible at a glance rather than requiring the reader to parse labels.
 */
export const STANCE_ORDER: Stance[] = ["APPROVED", "SUPPORTED", "REQUESTED", "OPPOSED"];

// --- Read models -----------------------------------------------------------

/** Mirrors the `DecisionStance` dataclass. */
export type DecisionStance = {
  id: string;
  decision_id: string;
  workspace_id: string;
  /**
   * The name as recorded when the stance was taken. Free text, `NOT NULL`, and
   * **permanent** — it is audit data, not a denormalised copy of the directory.
   *
   * It stays even when `board_member_id` resolves, because the two answer different
   * questions: this is what was minuted, that is who the minute refers to. Collapsing
   * them would lose the record of what was actually written down.
   */
  person_name: string;
  /**
   * Optional resolution to the board directory. Shipped in CP5a (`0012_board_member`)
   * as a composite `(board_member_id, workspace_id)` foreign key, so a stance cannot
   * reference a director in another workspace.
   *
   * **Nullable forever.** A stance recorded before the directory existed, or against
   * someone who is not in it, is still a valid stance. Treat `null` as "not resolved",
   * never as an error, and never invent a name to fill it.
   */
  board_member_id: string | null;
  stance: Stance;
  comment: string | null;
  created_at: string; // ISO
  updated_at: string; // ISO
};

/** Mirrors the `Decision` dataclass. */
export type Decision = {
  id: string;
  meeting_id: string;
  agenda_item_id: string | null;
  workspace_id: string;
  title: string;
  rationale: string | null;
  status: DecisionStatus;
  /** The decision that replaces this one, or is proposed to while this one is still `approved`. */
  superseded_by_id: string | null;
  /** Optimistic-concurrency counter, not a published-version number. */
  version: number;
  created_at: string; // ISO
  updated_at: string; // ISO
  /** Who may read this record: the level of the notes it came from. 0 is everyone. */
  sensitivity: Sensitivity;
  stances: DecisionStance[];
  /** Positions above the reader's clearance. "No stances" is only true when this is 0. */
  withheld_stances: number;
};

// --- Derived helpers -------------------------------------------------------

/** How many positions are on record, including those the reader may not see. */
export function stanceCount(d: Decision): string {
  const hidden = d.withheld_stances > 0 ? `${d.withheld_stances} above your clearance` : "";
  if (d.stances.length === 0) return hidden ? `Stances: ${hidden}` : "No stances recorded";
  return `${d.stances.length} ${d.stances.length === 1 ? "stance" : "stances"} recorded${hidden && `, ${hidden}`}`;
}

/** Counts by stance, in `STANCE_ORDER`, omitting stances nobody took. */
export function stanceBreakdown(d: Decision): { stance: Stance; count: number }[] {
  return STANCE_ORDER.map((stance) => ({
    stance,
    count: d.stances.filter((s) => s.stance === stance).length,
  })).filter((row) => row.count > 0);
}

/**
 * Follows `superseded_by_id` to the decision that replaced this one.
 *
 * Returns `null` rather than throwing when the target is absent: a reader may
 * hold a decision whose replacement they are not cleared to see, and a missing
 * link is a legitimate state, not an error.
 */
export function supersededBy(d: Decision, all: Decision[]): Decision | null {
  if (!d.superseded_by_id) return null;
  return all.find((x) => x.id === d.superseded_by_id) ?? null;
}

/** Meetings whose decisions can no longer be added or changed (`meridian/decisions.py`). */
export const DECISION_LOCKED_MEETING_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled"]);

export type DecisionCreate = { meeting_id: string; title: string; rationale: string | null };
/** What the board settled on. A proposed decision can still be settled after its meeting has finished. */
export type DecisionOutcome = Exclude<DecisionStatus, "proposed" | "superseded">;
export type DecisionReplacement = { expected_version: number; new_title: string; meeting_id: string; rationale: string | null };
export type DecisionCorrection = { expected_version: number; reason: string; title?: string; rationale?: string | null };

// --- API client ------------------------------------------------------------

/** Meridian decisions API. Without `meeting_id`, `list` covers the whole workspace. */
export const decisionsApi = {
  /** Newest first. */
  async list(opts?: { meeting_id?: string; status?: DecisionStatus }): Promise<Decision[]> {
    const decisions = await apiGet<Decision[]>("/decisions", opts);
    return decisions.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  /** Adds a `proposed` decision by hand. */
  async create(body: DecisionCreate): Promise<Decision> {
    return apiPost<Decision>("/decisions", body);
  },

  /** Changes a proposed decision. Send only what moved; the server keeps the old words and the reason. */
  async correct(id: string, body: DecisionCorrection): Promise<Decision> {
    return apiPatch<Decision>(`/decisions/${encodeURIComponent(id)}`, body);
  },

  async settle(id: string, new_status: DecisionOutcome, expected_version: number): Promise<Decision> {
    return apiPost<Decision>(`/decisions/${encodeURIComponent(id)}/transition`, { new_status, expected_version });
  },

  /**
   * Proposes a new decision in place of an approved one, which stays in force until the new one is
   * approved. Also takes a deferred one up again; that one stays deferred.
   */
  async replace(id: string, body: DecisionReplacement): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/supersede`, body);
  },

  async history(id: string): Promise<RecordHistory> {
    return apiGet<RecordHistory>(`/decisions/${encodeURIComponent(id)}/history`);
  },
};
