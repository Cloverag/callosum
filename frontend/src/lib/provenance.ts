// Where institutional memory came from, computed from the graph itself.

import type { GraphView } from "./graph";

export type ProvenanceEntry = {
  documentId: string;
  /** The document's title. */
  label: string;
  /** Entities this document introduced that no earlier document had. */
  entities: number;
  /** Relationships extracted from it. */
  relationships: number;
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

    return {
      documentId: id,
      label: title,
      entities: nodes.length,
      relationships: view.edges.filter((e) => e.documentId === id).length,
      decisions: nodes
        .filter((n) => n.type === "Decision")
        .map((n) => ({ id: n.id, label: n.label })),
    };
  });
}
