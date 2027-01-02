// What the dashboard and the memory page say about the graph.
//
// A figure here is counted from the live graph (`lib/graph.ts`), measured by the eval
// harness on the sample corpus (`QUALITY`, labelled as such where it renders), or `null`
// with the reason beside it. Nothing is estimated.

import { graphApi, type GraphView, sentence } from "@/lib/graph";
import { provenanceOf } from "@/lib/provenance";

export type MemoryHealth = {
  /** Share of graph edges with a located verbatim evidence quote; `null` with no edges. */
  verifiedPct: number | null;
  entities: number;
  edges: number;
  /** Distinct ontology relation types actually present in the graph. */
  relationTypes: number;
  /** Documents that at least one shown fact came from. */
  documents: number;
  /** The graph was too large to read whole, so `relationTypes` and `documents` are minimums. */
  partial: boolean;
};

/** One measured result, as a raw count: "17 of 21" shows how few were tried. */
export type QualityMetric = { id: string; value: number; total: number };

/**
 * Split as the eval harness splits it (`docs/releases/meridian-p1.0.3.md`): `verified` is
 * deterministic and gated, `observed` depends on a language model and is only reported.
 */
export type GraphQuality = {
  verified: QualityMetric[];
  observed: QualityMetric[];
  /** Share of answers found with the grounding stage off and on, in percent. */
  ablation: { off: number; on: number };
  /** The day it was measured. */
  run: string;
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
  documentId: string;
};

export type DashboardInsights = {
  memory: MemoryHealth;
  quality: GraphQuality;
  approvedFacts: ApprovedFact[];
  /** By the meeting's title: how many, and the document that says so. */
  decidedIn: Record<string, { count: number; documentId: string }>;
  /** Titles of decisions a later one replaced. */
  replaced: string[];
  /** Institutional memory accumulating, document by document. Empty when it cannot be charted. */
  memoryGrowth: MemoryGrowthPoint[];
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

/** Somebody speaking for themselves: "I", "we", "my call". */
const FIRST_PERSON = /\b(?:I|I[’']\w+|we|we[’']\w+|my|our)\b/;

/** Who approved, opposed or owns something: what a reader comes for. */
const TELLING = new Set(["APPROVED", "OPPOSED", "SUPPORTED", "SUPERSEDES", "OWNS"]);

/** Up to five approved facts: the telling ones, or any when there are none yet. People's own words first, then the newest. */
function approvedFactsOf(view: GraphView): ApprovedFact[] {
  const quoted = view.edges.filter((e) => e.quote);
  const telling = quoted.filter((e) => TELLING.has(e.relation));
  return (telling.length > 0 ? telling : quoted)
    .reverse()
    .sort((a, b) => Number(FIRST_PERSON.test(b.quote)) - Number(FIRST_PERSON.test(a.quote)))
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      statement: `${sentence(e.sourceLabel, e.relation, e.targetLabel)}.`,
      quote: e.quote,
      source: e.document,
      documentId: e.documentId,
    }));
}

/** What the memory says each meeting decided, by the meeting's title. The board's own record may not hold it yet. */
function decidedInOf(view: GraphView): DashboardInsights["decidedIn"] {
  const found: DashboardInsights["decidedIn"] = {};
  for (const e of view.edges) if (e.relation === "MADE_IN") (found[e.targetLabel] ??= { count: 0, documentId: e.documentId }).count += 1;
  return found;
}

function memoryHealthOf(view: GraphView): MemoryHealth {
  const quoted = view.edges.filter((e) => e.quote).length;
  return {
    verifiedPct: view.edges.length ? Math.floor((quoted / view.edges.length) * 100) : null,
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
 * Measured by the eval harness on the sample corpus, not on the reader's workspace. Every number
 * can be reproduced from `eval/mechanism.csv` and `eval/results.md`.
 */
const QUALITY: GraphQuality = {
  verified: [
    { id: "candidate", value: 22, total: 22 },
    { id: "traversal", value: 21, total: 21 },
    { id: "rbac", value: 1, total: 1 },
  ],
  observed: [
    { id: "grounding", value: 17, total: 21 },
    { id: "precision", value: 1, total: 2 },
  ],
  ablation: { off: 38, on: 100 },
  run: "2026-07-20",
};

export function insightsOf(view: GraphView): DashboardInsights {
  return {
    memory: memoryHealthOf(view),
    quality: QUALITY,
    approvedFacts: approvedFactsOf(view),
    decidedIn: decidedInOf(view),
    replaced: view.edges.filter((e) => e.relation === "SUPERSEDES").map((e) => e.targetLabel),
    memoryGrowth: memoryGrowthOf(view),
  };
}

export const insightsApi = {
  get: async (): Promise<DashboardInsights> => insightsOf(await graphApi.get()),
};
