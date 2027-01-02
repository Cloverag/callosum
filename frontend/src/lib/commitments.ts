import type { Sensitivity } from "@/lib/documents";
import type { BadgeTone } from "@/components/ui/badge";

/**
 * Commitments — the accountable work a decision produced.
 *
 * Mirrors `meridian/commitments.py` and migration `0015_commitment` (PR #57, CP7),
 * with 42 integration tests behind it. Field names are snake_case and match the
 * Python dataclasses one for one, so the P3 swap is the `commitmentsApi` object and
 * nothing else.
 *
 * Where this file and `meridian/commitments.py` disagree, the Python is right.
 *
 * ---------------------------------------------------------------------------
 * TWO THINGS THIS SURFACE MUST NOT IMPLY
 * ---------------------------------------------------------------------------
 *
 * 1. **Nothing leaves without a person.** A send exists only after somebody saw the exact words and
 *    confirmed them (`lib/deliveries.ts`, migration `0041`). An e-mail, an external task, a commitment
 *    and a resolution must never look like one another.
 *
 * 2. **`blocked` is not a dead end.** The proposal's original arrow left blocked
 *    work with no way back; the shipped domain allows `blocked → in_progress`. A
 *    surface that renders blocked as terminal would misreport recoverable work as
 *    abandoned.
 */

// --- Status ----------------------------------------------------------------

/** `meridian/commitments.py:38-42`. */
import { apiGet, apiPatch, apiPost } from "@/lib/http";
import type { RecordHistory } from "@/lib/corrections";
import type { DecisionStatus } from "@/lib/decisions";
import type { Delivery } from "@/lib/deliveries";

export type CommitmentStatus =
  | "open"
  | "in_progress"
  | "blocked"
  | "completed"
  | "cancelled";

export const COMMITMENT_STATUS_LABEL: Record<CommitmentStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const COMMITMENT_STATUS_TONE: Record<CommitmentStatus, BadgeTone> = {
  open: "open",
  in_progress: "accent",
  blocked: "warning",
  completed: "success",
  cancelled: "neutral",
};

/** What a list says about it. Late work says so first, wherever it is shown. */
export const commitmentState = (c: Pick<Commitment, "status" | "due_date">): { label: string; tone: BadgeTone } =>
  isOverdue(c, todayLocal()) ? { label: "Overdue", tone: "danger" } : { label: COMMITMENT_STATUS_LABEL[c.status], tone: COMMITMENT_STATUS_TONE[c.status] };

export const COMMITMENT_STATUSES = Object.keys(
  COMMITMENT_STATUS_LABEL,
) as CommitmentStatus[];

/**
 * The state machine, copied from `_ALLOWED_TRANSITIONS`.
 *
 * `blocked` is deliberately **not** terminal — blocked work is expected to resume.
 * Only `completed` and `cancelled` close. `open → completed` is absent on purpose:
 * it would skip the work.
 */
export const COMMITMENT_TRANSITIONS: Record<CommitmentStatus, CommitmentStatus[]> = {
  open: ["in_progress", "blocked", "cancelled"],
  in_progress: ["completed", "blocked", "cancelled"],
  blocked: ["in_progress", "cancelled"],
  completed: [],
  cancelled: [],
};

/** Statuses that still represent outstanding work — mirrors `Commitment.is_open`. */
export const OPEN_STATUSES: readonly CommitmentStatus[] = ["open", "in_progress", "blocked"];

export function isTerminal(status: CommitmentStatus): boolean {
  return COMMITMENT_TRANSITIONS[status].length === 0;
}

// --- Delivery (inert in P2 — see the note at the top) ----------------------

export type DeliveryStatus = "not_dispatched" | "pending" | "delivered" | "failed";

// --- Read models -----------------------------------------------------------

/** Mirrors the `CommitmentUpdate` dataclass. Append-only in the backend. */
export type CommitmentUpdate = {
  id: string;
  commitment_id: string;
  /** Required by the domain — a status change can never be recorded without a reason. */
  note: string;
  /** The status this update moved the commitment to, or `null` if it only reported progress. */
  new_status: CommitmentStatus | null;
  author_board_member_id: string | null;
  /** Who was signed in when it was written. `null` for updates from before that was kept. */
  written_by: string | null;
  created_at: string; // ISO
  workspace_id: string;
};

/** Mirrors the `Commitment` dataclass. */
export type Commitment = {
  id: string;
  /** NOT NULL in the schema. A commitment cannot exist without a source decision. */
  decision_id: string;
  /** The formal instrument, when the decision produced one. */
  resolution_id: string | null;
  owner_board_member_id: string;
  accountable_team: string | null;
  title: string;
  detail: string | null;
  /** `DATE`, not a timestamp — a deadline is a calendar day. */
  due_date: string | null; // YYYY-MM-DD
  status: CommitmentStatus;
  completed_at: string | null; // ISO
  external_system: string | null;
  external_task_id: string | null;
  delivery_status: DeliveryStatus;
  delivery_attempts: number;
  version: number;
  created_at: string; // ISO
  updated_at: string; // ISO
  workspace_id: string;
  /** Who may read this record. 0 is everyone. */
  sensitivity: Sensitivity;
  updates: CommitmentUpdate[];
  /** `null`, like the status, when the decision is above the reader's clearance. */
  decision_title: string | null;
  decision_status: DecisionStatus | null;
  /** Newest first. */
  deliveries: Delivery[];
};

/** Why open work of the caller's own is listed by `mine`. */
export type MineReason = "overdue" | "due_soon" | "blocked" | "changed" | "decision_replaced" | "decision_dropped";

/** What the state of its decision means for work that is still open. A passed one needs no word. */
export const DECISION_NOTE: Partial<Record<DecisionStatus, string>> = {
  proposed: "Its decision has not passed yet",
  deferred: "Its decision was deferred",
  superseded: "Its decision was replaced",
  rejected: "Its decision was turned down",
  withdrawn: "Its decision was withdrawn",
};

export type MyCommitment = Pick<Commitment, "id" | "title" | "status" | "due_date" | "decision_id" | "decision_title"> & { reasons: MineReason[] };

export type MyCommitments = { items: MyCommitment[]; reminder_days: number };

// --- Derived helpers -------------------------------------------------------

/** A commitment without detail and trail (`?brief=true`): what a short line shows. */
export type CommitmentBrief = Pick<Commitment, "id" | "decision_id" | "resolution_id" | "owner_board_member_id" | "title" | "status" | "due_date" | "sensitivity" | "version">;

/** One page, soonest due first. `counts` and `overdue` are over everything the reader may see. */
export type CommitmentPage = { items: Commitment[]; total: number; counts: Partial<Record<CommitmentStatus, number>>; overdue: number; next: string | null };

/** Mirrors `Commitment.is_open`. */
export function isOpen(c: Pick<Commitment, "status">): boolean {
  return OPEN_STATUSES.includes(c.status);
}

/**
 * Mirrors `Commitment.is_overdue(today=...)`, including the awkward part.
 *
 * `today` is a parameter rather than `new Date()` for the same reason the Python
 * takes it: a value that changes under the caller makes a report irreproducible, and
 * this is exactly the kind of number that ends up on a dashboard. The page decides
 * what "today" is, once.
 *
 * Closed work is never overdue. It may have been *delivered* late, but an overdue
 * list that includes finished work is not an overdue list.
 */
export function isOverdue(c: Pick<Commitment, "status" | "due_date">, today: string): boolean {
  if (!c.due_date || !isOpen(c)) return false;
  // Both are YYYY-MM-DD, so a string compare is a date compare — and avoids the
  // timezone shift that parsing a bare date into a Date would introduce.
  return c.due_date < today;
}

/** Local calendar day as `YYYY-MM-DD`, for passing to `isOverdue`. */
export function todayLocal(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

type CommitmentDetails = {
  title: string;
  owner_board_member_id: string;
  due_date: string | null;
  accountable_team: string | null;
  detail: string | null;
};
export type CommitmentCreate = CommitmentDetails & { decision_id: string };
export type CommitmentProgress = { expected_version: number; note: string; new_status: CommitmentStatus | null };
export type CommitmentCorrection = Partial<CommitmentDetails> & { expected_version: number; reason: string };

// --- API client ------------------------------------------------------------

/**
 * Meridian commitments API. **Live; the in-memory mock is gone.**
 *
 * The mock survived CP-C because the backend endpoint landed in the same checkpoint
 * and the client swap was never done — found by running the application and seeing
 * seeded commitments missing from a page that was rendering fabricated ones.
 *
 * All four filters are the domain's own. `open_only` is the one that earns its place:
 * "what is still outstanding" is the question a board asks, and no single status
 * answers it.
 */
export const commitmentsApi = {
  async list(opts?: {
    decision_id?: string;
    owner_board_member_id?: string;
    status?: CommitmentStatus;
    open_only?: boolean;
  }): Promise<Commitment[]> {
    return apiGet<Commitment[]>("/commitments", {
      decision_id: opts?.decision_id,
      owner_board_member_id: opts?.owner_board_member_id,
      status: opts?.status,
      open_only: opts?.open_only ? "true" : undefined,
    });
  },

  /** The same records in the same order, for a list that only names them. */
  async brief(opts?: { open_only?: boolean; meeting_id?: string }): Promise<CommitmentBrief[]> {
    return apiGet<CommitmentBrief[]>("/commitments", { open_only: opts?.open_only ? "true" : undefined, meeting_id: opts?.meeting_id, brief: "true" });
  },

  async page(opts: { limit: number; today: string; after?: string; status?: CommitmentStatus[]; open_only?: boolean; overdue_only?: boolean }): Promise<CommitmentPage> {
    return apiGet<CommitmentPage>("/commitments/page", {
      ...opts,
      open_only: opts.open_only ? "true" : undefined,
      overdue_only: opts.overdue_only ? "true" : undefined,
    });
  },

  /** The caller's own open work that needs them, soonest due first. */
  async mine(today: string): Promise<MyCommitments> {
    return apiGet<MyCommitments>("/commitments/mine", { today });
  },

  async get(id: string): Promise<Commitment> {
    return apiGet<Commitment>(`/commitments/${encodeURIComponent(id)}`);
  },

  /** Adds an `open` commitment by hand, on the decision it came from. */
  async create(body: CommitmentCreate): Promise<Commitment> {
    return apiPost<Commitment>("/commitments", body);
  },

  /** Changes an open commitment. Send only what moved; the server keeps the old values and the reason. */
  async correct(id: string, body: CommitmentCorrection): Promise<Commitment> {
    return apiPatch<Commitment>(`/commitments/${encodeURIComponent(id)}`, body);
  },

  /** Adds to the trail. This is the only way the status moves, so a move always has its reason. */
  async update(id: string, body: CommitmentProgress): Promise<Commitment> {
    return apiPost<Commitment>(`/commitments/${encodeURIComponent(id)}/updates`, body);
  },

  async history(id: string): Promise<RecordHistory> {
    return apiGet<RecordHistory>(`/commitments/${encodeURIComponent(id)}/history`);
  },
};
