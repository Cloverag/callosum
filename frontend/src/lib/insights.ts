// Dashboard insights.
//
// A figure here is counted from the live graph (`lib/graph.ts`), measured by the eval
// harness on the sample corpus (`QUALITY`, labelled as such where it renders), or `null`
// with the reason beside it. Nothing is estimated.

import { graphApi, type GraphView } from "@/lib/graph";
import { provenanceOf } from "@/lib/provenance";

export type MemoryHealth = {
  /** Share of graph edges with a located verbatim evidence quote; `null` with no edges. */
  verifiedPct: number | null;
  /**
   * Facts awaiting human approval before they enter institutional memory.
   * Backed by `proposed_change WHERE status = 'pending'` (see `store.pending()`).
   *
   * `null` means NOT MEASURED, and the UI must say so rather than print a number.
   * It is deliberately not `0`: no endpoint counts that queue yet, so a `0` would
   * assert "the queue is empty" without anyone having looked.
   */
  pendingReview: number | null;
  /**
   * Rejected-but-retained extractions (the extraction process is the dataset).
   * Backed by the `extraction_failure` table (see `store.failure_stats()`).
   * `null` for the same reason as `pendingReview` above.
   */
  quarantined: number | null;
  entities: number;
  edges: number;
  /** Distinct ontology relation types actually present in the graph. */
  relationTypes: number;
  /** Documents that at least one shown fact came from. */
  documents: number;
  /** The graph was too large to read whole, so `relationTypes` and `documents` are minimums. */
  partial: boolean;
};

/**
 * One measured evaluation metric. `value / total` is the raw count so the card can
 * show the fraction as well as the ratio — "17 / 21" is a more honest research
 * claim than "81%" alone, because it exposes how small the denominator is.
 */
export type QualityMetric = {
  id: string;
  label: string;
  value: number;
  total: number;
  /** What the number means, in board English. */
  hint: string;
};

/**
 * Graph quality, split by the SAME three-tier structure the eval harness uses
 * (see `docs/releases/meridian-p1.0.3.md`). The distinction is the point:
 * `verified` is deterministic and gated — it reruns identically with no cloud
 * LLM in the loop — while `observed` depends on a non-deterministic model and
 * is reported, never gated. Collapsing the two into one "health %" is precisely
 * the thing this panel exists to stop.
 */
export type GraphQuality = {
  /** Required tier — the p1.0.3 mechanism gate. Deterministic, no LLM. */
  verified: QualityMetric[];
  /** Observed tier — planner behaviour, LLM-dependent. */
  observed: QualityMetric[];
  /** Measured contribution of the grounding stage: same engine, grounding off vs on. */
  ablation: { off: number; on: number };
  /** Provenance so a reader can reproduce every number above. */
  source: { run: string; files: string[] };
};

/**
 * A board fact with the verbatim quote that evidences it.
 *
 * **Derived from the graph, never written by hand** (`rules.md` §2). There is no
 * `approvedAt`: the graph carries no approval dates, so any date would be invented.
 */
export type ApprovedFact = {
  id: string;
  /** Plain-language statement of the fact. */
  statement: string;
  /** The verbatim source quote that grounds it (contiguous, single-speaker). */
  quote: string;
  /** Where the quote was located. */
  source: string;
};

/** Action counts that aren't derivable from the meetings/conflicts mocks. */
export type PendingActions = {
  /** `null` when not measured. A count that was never counted is not a zero. */
  decisionsToSign: number | null;
  docsToIngest: number | null;
};

// REMOVED 2026-07-28: `DecisionStatus` and `Decision` used to be declared here.
// They were invented — the status set was "approved" | "pending" | "proposed",
// and the domain has never had a "pending" decision, while "rejected",
// "superseded" and "deferred" were all missing. There were no stances at all.
//
// The real contract shipped in PR #22 (`meridian/decisions.py`, migration
// `0009_decision`, 20 integration tests). It now lives in `lib/decisions.ts`,
// mirrored field for field. Import from there.

/** Prep completeness for the next board meeting, 0–100 per track. */
export type BoardReadiness = {
  agenda: number;
  metrics: number;
  documents: number;
  approvals: number;
};

export type DashboardInsights = {
  /** How ready the next board pack is, by track. */
  readiness: BoardReadiness | null;
  memory: MemoryHealth;
  quality: GraphQuality;
  approvedFacts: ApprovedFact[];
  /**
   * Weekly review throughput, oldest → newest. Feeds the sparkline.
   *
   * `null` = not measured. This is throughput of the *same* approval queue that
   * backs `memory.pendingReview`, so it cannot be real while that one is not.
   */
  reviewVelocity: number[] | null;
  /** Institutional memory accumulating, document by document. Empty when it cannot be charted. */
  memoryGrowth: MemoryGrowthPoint[];
  pending: PendingActions;
};

/**
 * The graph after each source document is ingested. Cumulative and de-duplicated:
 * a person named in three meetings is one entity, so the curve flattens where a
 * document mostly refers to things already known — which is the honest shape of
 * institutional memory, and more informative than a smooth upward line.
 *
 * NOT a time series. The x-axis is ingestion order, because that is the axis the
 * data actually has; inventing dates for it would be fabrication.
 */
export type MemoryGrowthPoint = {
  /** Source document, in ingestion order. Titles repeat across revisions, ids do not. */
  documentId: string;
  label: string;
  edges: number;
  entities: number;
};

/** The five facts about who approved, reversed or owns something, newest source first. */
function approvedFactsOf(view: GraphView): ApprovedFact[] {
  const ACTIONS: Record<string, string> = {
    APPROVED: "approved",
    SUPERSEDES: "supersedes",
    OWNS: "owns",
  };

  return view.edges
    .filter((e) => e.relation in ACTIONS)
    .slice(-5)
    .reverse()
    .map((e) => ({
      id: e.id,
      statement: `${e.sourceLabel} ${ACTIONS[e.relation]} ${e.targetLabel}.`,
      quote: e.quote,
      source: e.document,
    }));
}

function memoryHealthOf(view: GraphView): MemoryHealth {
  const quoted = view.edges.filter((e) => e.quote).length;
  return {
    verifiedPct: view.edges.length ? Math.floor((quoted / view.edges.length) * 100) : null,
    // No endpoint counts `proposed_change` or `extraction_failure` yet.
    pendingReview: null,
    quarantined: null,
    entities: view.totalNodes,
    edges: view.totalEdges,
    relationTypes: new Set(view.edges.map((e) => e.relation)).size,
    documents: view.documents.length,
    partial: view.truncated,
  };
}

function memoryGrowthOf(view: GraphView): MemoryGrowthPoint[] {
  // Part of a graph would chart as less growth than there was.
  if (view.truncated) return [];
  let edges = 0;
  let entities = 0;
  return provenanceOf(view).map((p) => ({
    documentId: p.documentId,
    label: p.label,
    edges: (edges += p.relationships),
    entities: (entities += p.entities),
  }));
}

/**
 * Measured by the eval harness on the sample corpus, not on the reader's workspace.
 * Every number is reproducible from the files it names.
 */
const QUALITY: GraphQuality = {
  verified: [
    {
      id: "candidate",
      label: "Candidate recall",
      value: 22,
      total: 22,
      hint: "Questions whose gold entity appeared in the retrieved candidate set. A hard ceiling on everything downstream — the planner may only ground to names this stage surfaced.",
    },
    {
      id: "traversal",
      label: "Traversal",
      value: 21,
      total: 21,
      hint: "Given a correct starting entity, the graph returned every required edge. Measured on gold seeds, so it isolates the engine from the linking stage above it.",
    },
    {
      id: "rbac",
      label: "RBAC fail-closed",
      value: 1,
      total: 1,
      hint: "A caller below the required clearance was refused the restricted content, in SQL and in Cypher, before it ever reached the model.",
    },
  ],
  observed: [
    {
      id: "grounding",
      label: "Entity grounding",
      value: 17,
      total: 21,
      hint: "The planner mapped the question's wording to the right node — e.g. \"metered billing\" to \"Pricing Model B\". The Grounding Error Rate (19%) is simply the inverse of this number, not a separate measurement.",
    },
    {
      id: "precision",
      label: "Grounding precision",
      value: 1,
      total: 2,
      hint: "Questions with no referent in the graph at all, where the correct behaviour is to abstain. The known open weakness: the linker does not always refuse.",
    },
  ],
  ablation: { off: 38, on: 100 },
  source: {
    run: "2026-07-20",
    files: ["eval/mechanism.csv", "eval/results.md"],
  },
};

export function insightsOf(view: GraphView): DashboardInsights {
  return {
    // Nothing computes readiness: each track first needs a stated denominator.
    readiness: null,
    memory: memoryHealthOf(view),
    quality: QUALITY,
    approvedFacts: approvedFactsOf(view),
    reviewVelocity: null,
    memoryGrowth: memoryGrowthOf(view),
    // The page counts proposed decisions itself. Nothing knows of a document waiting to
    // be ingested, so that count has no source at all.
    pending: { decisionsToSign: null, docsToIngest: null },
  };
}

export const insightsApi = {
  get: async (): Promise<DashboardInsights> => insightsOf(await graphApi.get()),
};
