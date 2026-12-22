import { apiGet } from "@/lib/http";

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

export function toGraphView(response: GraphResponse): GraphView {
  const titles = new Map(response.documents.map((d) => [d.id, d.title]));
  const names = new Map(response.entities.map((e) => [e.id, e.name]));
  const degree = new Map<string, number>();
  for (const { source, target } of response.relationships) {
    for (const id of new Set([source, target])) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  return {
    documents: response.documents,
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

export const graphApi = {
  get: async (): Promise<GraphView> => toGraphView(await apiGet<GraphResponse>("/graph")),
};
