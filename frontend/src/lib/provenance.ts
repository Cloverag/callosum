// Where institutional memory came from, computed from the graph itself.

import { nodeTypeLabel, type GraphView } from "./graph";

export type ProvenanceEntry = {
  documentId: string;
  /** The document's title. */
  label: string;
  /** Entities this document introduced that no earlier document had. */
  entities: number;
  /** Relationships extracted from it. */
  relationships: number;
  /** Entity types it contributed, largest first. */
  types: { type: string; label: string; count: number }[];
  /** Decisions first recorded here — the reason a board reads a document at all. */
  decisions: { id: string; label: string }[];
};

/**
 * Group the graph by source document, in ingestion order.
 *
 * The server credits each entity to the first document that supports it, so re-mentions
 * do not double-count and the totals reconcile with the graph.
 */
export function provenanceOf(view: GraphView): ProvenanceEntry[] {
  return view.documents.map(({ id, title }) => {
    const nodes = view.nodes.filter((n) => n.documentId === id);

    const counts = new Map<string, number>();
    for (const n of nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);

    return {
      documentId: id,
      label: title,
      entities: nodes.length,
      relationships: view.edges.filter((e) => e.documentId === id).length,
      types: [...counts.entries()]
        .map(([type, count]) => ({ type, label: nodeTypeLabel(type), count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
      decisions: nodes
        .filter((n) => n.type === "Decision")
        .map((n) => ({ id: n.id, label: n.label })),
    };
  });
}
