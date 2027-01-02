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
import type { CommitmentStatus } from "@/lib/commitments";
import type { RecordHistory } from "@/lib/corrections";
import { readableTitle } from "@/lib/utils";
import type { ResolutionStatus } from "@/lib/resolutions";

export type DecisionStatus =
  | "proposed"
  | "approved"
  | "rejected"
  | "superseded"
  | "deferred"
  | "withdrawn";

export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  proposed: "Proposed",
  // "Approved" beside "Reject Model B" reads as a contradiction. A board passes a motion, whatever it says.
  approved: "Passed",
  rejected: "Not passed",
  superseded: "Superseded",
  deferred: "Deferred",
  withdrawn: "Withdrawn",
};

export const DECISION_STATUS_TONE: Record<DecisionStatus, BadgeTone> = {
  proposed: "open", // a ring: nothing is settled
  approved: "success",
  rejected: "danger",
  superseded: "neutral",
  deferred: "warning",
  withdrawn: "neutral",
};

export const DECISION_STATUSES = Object.keys(DECISION_STATUS_LABEL) as DecisionStatus[];

/**
 * The domain state machine, copied from `_ALLOWED_TRANSITIONS`.
 *
 * Five of the six states are terminal. `approved` is terminal here because its
 * only exit is `supersede_decision()`, which creates a *new* decision rather than
 * mutating this one — that is what keeps an approved decision immutable.
 *
 * `deferred` is terminal by design (owner decision, 2026-07-27): a deferred motion
 * closes as deferred, and re-examination creates a new motion referencing it, so
 * the minutes and voting record of the meeting that deferred it stay intact.
 */
export const DECISION_TRANSITIONS: Record<DecisionStatus, DecisionStatus[]> = {
  proposed: ["approved", "rejected", "deferred", "withdrawn"],
  approved: [],
  rejected: [],
  superseded: [],
  deferred: [],
  withdrawn: [],
};

/** Work can be added to a decision unless it was turned down, taken back or replaced. */
export const takesWork = (d: Pick<Decision, "status">) => d.status !== "rejected" && d.status !== "superseded" && d.status !== "withdrawn";

/** The status as a reader needs it. The record of an approved decision never changes, so what the documents say happened later is added. */
export const decisionState = (d: Pick<Decision, "status">, replaced: boolean): { label: string; tone: BadgeTone } =>
  replaced && d.status === "approved" ? { label: "Passed, later replaced", tone: "neutral" } : { label: DECISION_STATUS_LABEL[d.status], tone: DECISION_STATUS_TONE[d.status] };

/** True when the only way forward is a new decision record. */
export function isTerminal(status: DecisionStatus): boolean {
  return DECISION_TRANSITIONS[status].length === 0;
}

// --- Stances ---------------------------------------------------------------

/** `meridian/decisions.py:41-46`. Uppercase in the domain; do not lowercase them. */
export type Stance = "SUPPORTED" | "OPPOSED" | "APPROVED" | "REQUESTED";

/** Said of the decision and not of the plan: whoever backs "Reject Model B" is against Model B, so that one is spelled out. */
export function stanceLabel(stance: Stance, title: string): string {
  if (stance === "REQUESTED" || !/^reject\b/i.test(title)) return STANCE_LABEL[stance];
  return { SUPPORTED: "For rejecting it", OPPOSED: "Against rejecting it", APPROVED: "Approved rejecting it" }[stance];
}

/** Whether the board could have settled it by now. Before its meeting there is no outcome to ask for. */
export const awaitsOutcome = (d: Pick<Decision, "status" | "meeting_id">, meetings: { id: string; scheduled_start: string | null }[]) => {
  const start = meetings.find((m) => m.id === d.meeting_id)?.scheduled_start;
  return d.status === "proposed" && !(start && new Date(start) > new Date());
};

export const STANCE_LABEL: Record<Stance, string> = {
  SUPPORTED: "Backed it",
  OPPOSED: "Opposed it",
  APPROVED: "Approved it",
  REQUESTED: "Asked for changes",
};

// --- Read models -----------------------------------------------------------

/** Mirrors the `DecisionStance` dataclass. */
export type DecisionStance = {
  /** What tells this person apart, when another of that name took a position here too. */
  person_note: string | null;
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

/** A decision without rationale and stances (`?brief=true`): what naming and counting one needs. */
export type DecisionBrief = Pick<Decision, "id" | "meeting_id" | "title" | "status" | "superseded_by_id" | "created_at">;

/** One page of decisions, in the order the page shows them: open ones first, then newest. */
export type DecisionPage = { items: Decision[]; total: number; counts: Partial<Record<DecisionStatus, number>>; next: string | null };

/** Mirrors the `Decision` dataclass. */
export type Decision = {
  id: string;
  meeting_id: string;
  agenda_item_id: string | null;
  workspace_id: string;
  title: string;
  rationale: string | null;
  topic: string | null;
  requested_approval: string | null;
  owner_board_member_id: string | null;
  owner_name: string | null;
  effective_date: string | null; // YYYY-MM-DD
  settled_at: string | null; // ISO
  /** The name of the person who recorded the outcome. */
  settled_by: string | null;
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

/** The name, and what tells two people of that name apart. */
export const calledOn = (s: { person_name: string; person_note: string | null }) => (s.person_note ? `${s.person_name} (${s.person_note})` : s.person_name);

/** How many positions are on record, including those the reader may not see. */
export function stanceCount(d: Decision): string {
  const hidden = d.withheld_stances > 0 ? `${d.withheld_stances} above your clearance` : "";
  if (d.stances.length === 0) return hidden ? `Stances: ${hidden}` : "No stances recorded";
  return `${d.stances.length} ${d.stances.length === 1 ? "stance" : "stances"} recorded${hidden && `, ${hidden}`}`;
}

/**
 * Follows `superseded_by_id` to the decision that replaced this one.
 *
 * Returns `null` rather than throwing when the target is absent: a reader may
 * hold a decision whose replacement they are not cleared to see, and a missing
 * link is a legitimate state, not an error.
 */
export function supersededBy<T extends Pick<Decision, "id">>(d: Pick<Decision, "superseded_by_id">, all: T[]): T | null {
  if (!d.superseded_by_id) return null;
  return all.find((x) => x.id === d.superseded_by_id) ?? null;
}

/** Meetings whose decisions can no longer be added or changed (`meridian/decisions.py`). */
export const DECISION_LOCKED_MEETING_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled"]);

/** What a decision may say beyond its title and rationale (FR-DEC-01). */
type DecisionDetails = { topic?: string | null; requested_approval?: string | null; owner_board_member_id?: string | null; effective_date?: string | null };
export type DecisionCreate = DecisionDetails & { meeting_id: string; title: string; rationale: string | null };
/** What the board settled on. A proposed decision can still be settled after its meeting has finished. */
export type DecisionOutcome = Exclude<DecisionStatus, "proposed" | "superseded">;
export type DecisionReplacement = DecisionDetails & { expected_version: number; new_title: string; meeting_id: string; rationale: string | null };
export type DecisionCorrection = DecisionDetails & { expected_version: number; reason: string; title?: string; rationale?: string | null };

export type Evidence = { id: string; document_id: string; document_title: string; quote: string; added_by: string | null; added_at: string };
type Related = { id: string; title: string; status: DecisionStatus };

/** Everything on one decision's own page. What is above the reader's clearance is counted, not shown. */
export type DecisionRecord = {
  decision: Decision;
  meeting_title: string;
  meeting_date: string | null;
  /** The decisions this one replaces, or is proposed to. */
  replaces: Related[];
  replaced_by: Related | null;
  replaced_by_withheld: boolean;
  evidence: Evidence[];
  evidence_withheld: number;
  resolutions: { id: string; title: string; status: ResolutionStatus }[];
  commitments: { id: string; title: string; status: CommitmentStatus; owner_name: string | null; due_date: string | null }[];
  commitments_withheld: number;
  /** Why a passed decision needs no work, where somebody said so. */
  no_work: NoWork | null;
};

export type NoWork = { reason: string; said_by: string | null; said_at: string };
/** Passed decisions with neither work nor a reason for none, oldest first. */
export type WithoutWork = { items: { id: string; title: string; meeting_id: string; meeting_title: string; settled_at: string | null }[]; withheld: number };

/**
 * Adds a decision and, where the board has settled it already, its outcome. These are two writes. When
 * the second is refused the decision is there all the same, so this says so instead of failing: a form
 * left open would add it twice, or put its outcome on the next one.
 */
export async function addDecision({ new_status, ...decision }: Record<string, string | null>): Promise<string | null> {
  const made = await decisionsApi.create(decision as DecisionCreate);
  if (!new_status) return null;
  return decisionsApi.settle(made.id, new_status as DecisionOutcome, made.version).then(
    () => null,
    () => `“${made.title}” was added, but its outcome was not recorded. Record it on the decision.`,
  );
}

// --- API client ------------------------------------------------------------

/** Meridian decisions API. Without `meeting_id`, `list` covers the whole workspace. */
export const decisionsApi = {
  /** Newest first. */
  async list(opts?: { meeting_id?: string; status?: DecisionStatus }): Promise<Decision[]> {
    const decisions = await apiGet<Decision[]>("/decisions", opts);
    return decisions.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  /** The same records in the same order, for a list that only names or counts them. */
  async brief(opts?: { status?: DecisionStatus }): Promise<DecisionBrief[]> {
    const decisions = await apiGet<DecisionBrief[]>("/decisions", { ...opts, brief: "true" });
    return decisions.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async page(opts: { limit: number; after?: string; status?: DecisionStatus[]; meeting_id?: string; topic?: string; q?: string }): Promise<DecisionPage> {
    return apiGet<DecisionPage>("/decisions/page", opts);
  },

  async topics(): Promise<string[]> {
    return apiGet<string[]>("/decisions/topics");
  },

  async record(id: string): Promise<DecisionRecord> {
    const record = await apiGet<DecisionRecord>(`/decisions/${encodeURIComponent(id)}/record`);
    return { ...record, evidence: record.evidence.map((e) => ({ ...e, document_title: readableTitle(e.document_title) })) };
  },

  async withoutWork(): Promise<WithoutWork> {
    return apiGet<WithoutWork>("/decisions/without-work");
  },

  async noWork(id: string, reason: string): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/no-work`, { reason });
  },

  async liftNoWork(id: string): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/no-work/lift`);
  },

  async addEvidence(id: string, body: { document_id: string; quote: string }): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/evidence`, body);
  },

  async removeEvidence(id: string, evidenceId: string): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/evidence/${encodeURIComponent(evidenceId)}/remove`);
  },

  /** Recording again for the same person replaces what they said before. */
  async stance(id: string, body: { board_member_id: string; stance: Stance; comment: string | null }): Promise<void> {
    await apiPost(`/decisions/${encodeURIComponent(id)}/stance`, body);
  },

  async get(id: string): Promise<Decision> {
    return apiGet<Decision>(`/decisions/${encodeURIComponent(id)}`);
  },

  /** Adds a `proposed` decision by hand. */
  async create(body: DecisionCreate): Promise<Decision> {
    return apiPost<Decision>("/decisions", body);
  },

  /** Changes a proposed decision. Send only what moved; the server keeps the old words and the reason. */
  async correct(id: string, body: DecisionCorrection): Promise<Decision> {
    return apiPatch<Decision>(`/decisions/${encodeURIComponent(id)}`, body);
  },

  /** `effective_date` only with "approved"; left out, the one on record stays. */
  async settle(id: string, new_status: DecisionOutcome, expected_version: number, effective_date?: string): Promise<Decision> {
    return apiPost<Decision>(`/decisions/${encodeURIComponent(id)}/transition`, { new_status, expected_version, effective_date });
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
