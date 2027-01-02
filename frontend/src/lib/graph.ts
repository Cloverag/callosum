import { apiGet } from "@/lib/http";
import { readableTitle } from "@/lib/utils";

/**
 * The institutional-memory graph, from `GET /api/graph`.
 *
 * The server filters it to this caller's clearance and counts what it held back. Nothing
 * here filters or counts for permission: a row this file receives is a row the reader may see.
 */

/** Mirrors `GraphResponse` in `meridian/api/graph.py`. */
type GraphResponse = {
  /** The sources of the rows below, in the order they were ingested. */
  documents: GraphDocument[];
  entities: { id: string; name: string; type: string; document_id: string }[];
  relationships: {
    id: string;
    source: string;
    target: string;
    type: string;
    quote: string;
    document_id: string;
  }[];
  total_entities: number;
  total_relationships: number;
  withheld_entities: number;
  withheld_relationships: number;
  truncated: boolean;
};

export type GraphDocument = { id: string; title: string };

export type GraphNodeData = {
  id: string;
  label: string;
  /** An ontology type. A string because the server's ontology can grow before this file does. */
  type: string;
  /** The earliest readable document that supports it. Titles repeat across revisions, ids do not. */
  documentId: string;
  document: string;
  /** Edges shown touching this node; drives node size. */
  degree: number;
  /** Other names a person said are the same one. */
  also?: string[];
};

export type GraphEdgeData = {
  id: string;
  source: string;
  target: string;
  sourceLabel: string;
  targetLabel: string;
  relation: string;
  /** The verbatim quote located in the source. */
  quote: string;
  documentId: string;
  document: string;
};

export type GraphView = {
  documents: GraphDocument[];
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  /** Everything this caller may read, which is more than the lists when `truncated`. */
  totalNodes: number;
  totalEdges: number;
  /** Counts only, from the server. */
  withheldNodes: number;
  withheldEdges: number;
  truncated: boolean;
};

const NODE_TYPE_LABEL: Record<string, string> = {
  ActionItem: "Action item",
};

/** How an ontology type reads in the UI. An unknown one shows its own name. */
export function nodeTypeLabel(type: string): string {
  return NODE_TYPE_LABEL[type] ?? type;
}

/** Relations that do not read as English once the underscores are gone. */
const VERB: Record<string, string> = {
  ABOUT: "is about",
  ALIAS_OF: "is another name for",
  DERIVED_FROM: "comes from",
  EVIDENCE_FOR: "is evidence for",
  MADE_IN: "was made in",
  PRESENTED_AT: "was presented at",
  REPORTED_IN: "was reported in",
  SUPERSEDES: "replaced",
};

/** The same connection read from its other end: "Marcus opposed it" is, of the decision, "opposed by". */
const BACK: Record<string, string> = {
  ABOUT: "is the subject of",
  ALIAS_OF: "is also called",
  DERIVED_FROM: "led to",
  EVIDENCE_FOR: "is supported by",
  MADE_IN: "is where they made",
  OWNS: "owned by",
  PRESENTED_AT: "was shown",
  REPORTED_IN: "reports",
  SUPERSEDES: "replaced by",
  ATTENDED: "attended by",
  WORKS_AT: "employs",
};

/** `ASSIGNED_TO` reads as "assigned to". */
export const relation = (type: string) => VERB[type] ?? type.toLowerCase().replaceAll("_", " ");

/** Read from the name in the middle of the map outward. */
export const relationBack = (type: string) => BACK[type] ?? `${relation(type)} by`;

// These join a title rather than a name. "Raj approved Approve the deploy" needs its quotation marks.
const TITLE_FIRST = new Set(["ABOUT", "DERIVED_FROM", "MADE_IN", "SUPERSEDES"]);
const TITLE_LAST = new Set(["APPROVED", "DERIVED_FROM", "OPPOSED", "OWNS", "SUPERSEDES", "SUPPORTED"]);

/** A connection as a sentence, without its full stop. */
// "Marcus opposed Reject Model B" takes two readings. "Marcus opposed rejecting Model B" takes one.
const TOOK_SIDES = new Set(["APPROVED", "OPPOSED", "SUPPORTED"]);
const rejecting = (title: string) => title.replace(/^Reject /, "rejecting ");

export const sentence = (from: string, type: string, to: string) => TOOK_SIDES.has(type) && to.startsWith("Reject ") ? `${from} ${relation(type)} ${rejecting(to)}` :
  `${TITLE_FIRST.has(type) ? `“${from}”` : from.charAt(0).toUpperCase() + from.slice(1)} ${relation(type)} ${TITLE_LAST.has(type) ? `“${to}”` : to}`;

/** Remembered: every card of a page compares its title with every name in the memory. */
const flattened = new Map<string, string>();
const flat = (s: string) => {
  let f = flattened.get(s);
  if (f === undefined) {
    if (flattened.size > 10_000) flattened.clear();
    flattened.set(s, (f = s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim()));
  }
  return f;
};

/** Every approved connection of one decision that keeps its words. Matched by its whole title, never by a part of it. */
export const proofsOf = (view: GraphView | null, title: string): GraphEdgeData[] =>
  (view?.edges ?? []).filter((e) => e.quote && flat(e.quote) !== flat(e.targetLabel) && [e.sourceLabel, e.targetLabel].some((name) => flat(name) === flat(title)));

/** What one person said about it (a name that two people share proves nothing): the words on the record where a document proves them, or else the words only a document holds. */
export function saidBy(proofs: GraphEdgeData[], stance: { person_name: string; person_note?: string | null; stance: string; comment: string | null }): { words: string | null; proof?: GraphEdgeData } {
  const proof = proofs.find((e) => (stance.comment ? isProved([e], stance.comment) : !stance.person_note && e.sourceLabel === stance.person_name && e.relation === stance.stance));
  return { words: stance.comment ?? proof?.quote ?? null, proof };
}

/** Who took a side in a document, where the board's own record of the decision does not have them. */
export function alsoSaid(view: GraphView | null, decision: { title: string; stances: { person_name: string }[] }): GraphEdgeData[] {
  const onRecord = new Set(decision.stances.map((s) => s.person_name));
  return proofsOf(view, decision.title).filter((e) => ["SUPPORTED", "OPPOSED", "APPROVED"].includes(e.relation) && !onRecord.has(e.sourceLabel));
}

/** The approved fact that a later decision replaced this one, whatever its own status still says. */
export const replacedBy = (view: GraphView | null, title: string): GraphEdgeData | undefined =>
  view?.edges.find((e) => e.relation === "SUPERSEDES" && flat(e.targetLabel) === flat(title));

const SIDE: Record<string, "for" | "against"> = { SUPPORTED: "for", APPROVED: "for", OPPOSED: "against" };

/** What somebody said about a decision, where it is not how they are recorded as voting. People change their minds, so it is shown and not corrected. */
export function saidOtherwise(view: GraphView | null | undefined, title: string, person: string, vote: string): { edge: GraphEdgeData; side: "for" | "against" } | null {
  if (vote === "recused") return null;
  const said = (view?.edges ?? []).filter((e) => e.quote && SIDE[e.relation] && flat(e.targetLabel) === flat(title) && flat(e.sourceLabel) === flat(person));
  const edge = said.some((e) => SIDE[e.relation] === vote) ? undefined : said[0];
  return edge ? { edge, side: SIDE[edge.relation] } : null;
}

/** Who took a side on these decisions, in their documents. */
export const sidesOn = (view: GraphView | null, titles: string[]) => {
  const wanted = new Set(titles.map(flat));
  return (view?.edges ?? []).filter((e) => SIDE[e.relation] && e.quote && wanted.has(flat(e.targetLabel)));
};

const WORK = new Set(["OWNS", "ASSIGNED_TO"]);

/** What the documents of a meeting, or of every meeting, name and nobody has put on record: its decisions, who took a side on them, and the work somebody took on. */
export function unrecorded(view: GraphView | null, meetingTitle: string | null, decisions: string[], commitments: string[]): { decisions: GraphEdgeData[]; sides: GraphEdgeData[]; work: { edge: GraphEdgeData; task: string; owner: string }[] } {
  const made = (view?.edges ?? []).filter((e) => e.relation === "MADE_IN" && (meetingTitle === null || flat(e.targetLabel) === flat(meetingTitle)));
  const from = new Set(made.map((e) => e.documentId));
  const type = new Map(view?.nodes.map((n) => [n.id, n.type]));
  const [decided, taken] = [new Set(decisions.map(flat)), new Set(commitments.map(flat))];
  const missing = made.filter((e) => !decided.has(flat(e.sourceLabel)));
  return {
    decisions: missing,
    sides: sidesOn(view, missing.map((e) => e.sourceLabel)),
    work: (view?.edges ?? []).filter((e) => WORK.has(e.relation) && from.has(e.documentId)).flatMap((edge) => {
      const ends = [[edge.source, edge.sourceLabel], [edge.target, edge.targetLabel]];
      const task = ends.find(([id]) => type.get(id) === "ActionItem")?.[1];
      const owner = ends.find(([id]) => type.get(id) === "Person")?.[1];
      return task && owner && !taken.has(flat(task)) ? [{ edge, task, owner }] : [];
    }),
  };
}

/** Whether these words stand in one of those quotes, letter for letter but for spaces, capitals and curly marks. */
export const isProved = (proofs: GraphEdgeData[], words: string) => {
  const said = flat(words).replace(/[.]$/, "");
  return said !== "" && proofs.some((e) => flat(e.quote).includes(said));
};

/** What somebody said first: two words that only name a meeting prove little. */
export const sayingFirst = (edges: GraphEdgeData[]) => {
  const says = (e: GraphEdgeData) => Number(e.quote.split(" ").length > 3);
  return [...edges].sort((a, b) => says(b) - says(a));
};

export function toGraphView(response: GraphResponse): GraphView {
  const documents = response.documents.map((d) => ({ ...d, title: readableTitle(d.title) }));
  const titles = new Map(documents.map((d) => [d.id, d.title]));
  const names = new Map(response.entities.map((e) => [e.id, e.name]));
  const degree = new Map<string, number>();
  for (const { source, target } of response.relationships) {
    for (const id of new Set([source, target])) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  return {
    documents,
    nodes: response.entities.map((e) => ({
      id: e.id,
      label: e.name,
      type: e.type,
      documentId: e.document_id,
      document: titles.get(e.document_id) ?? "",
      degree: degree.get(e.id) ?? 0,
    })),
    edges: response.relationships.map((r) => ({
      id: r.id,
      source: r.source,
      target: r.target,
      sourceLabel: names.get(r.source) ?? r.source,
      targetLabel: names.get(r.target) ?? r.target,
      relation: r.type,
      quote: r.quote,
      documentId: r.document_id,
      document: titles.get(r.document_id) ?? "",
    })),
    totalNodes: response.total_entities,
    totalEdges: response.total_relationships,
    withheldNodes: response.withheld_entities,
    withheldEdges: response.withheld_relationships,
    truncated: response.truncated,
  };
}

/** Names somebody has said are one are drawn as one, under the name the others stand for, with everything any of them is joined to. */
export function joinAliases(view: GraphView): GraphView {
  const main = new Map(view.edges.filter((e) => e.relation === "ALIAS_OF" && e.source !== e.target).map((e) => [e.source, e.target]));
  if (main.size === 0) return view;
  const home = (id: string) => {
    const seen = new Set<string>();
    while (main.has(id) && !seen.has(id)) {
      seen.add(id);
      id = main.get(id)!;
    }
    return id;
  };
  const label = new Map(view.nodes.map((n) => [n.id, n.label]));
  const kept = new Set(view.nodes.map((n) => n.id).filter((id) => home(id) === id));
  // A ring of aliases, or one whose main name is above the reader's clearance: it stays as it is.
  const to = (id: string) => (kept.has(home(id)) ? home(id) : id);
  const edges = view.edges
    .filter((e) => e.relation !== "ALIAS_OF" || to(e.source) !== to(e.target))
    .map((e) => ({ ...e, source: to(e.source), target: to(e.target), sourceLabel: label.get(to(e.source)) ?? e.sourceLabel, targetLabel: label.get(to(e.target)) ?? e.targetLabel }));
  const nodes = view.nodes.filter((n) => to(n.id) === n.id).map((n) => ({
    ...n,
    // One name can be there twice, as two types.
    also: [...new Set(view.nodes.filter((o) => o.id !== n.id && to(o.id) === n.id && o.label !== n.label).map((o) => o.label))],
    degree: edges.filter((e) => e.source === n.id || e.target === n.id).length,
  }));
  return { ...view, nodes, edges };
}

export const graphApi = {
  get: async (): Promise<GraphView> => toGraphView(await apiGet<GraphResponse>("/graph")),
};
