/** A `GET /api/graph` body: two documents, one unknown entity type, one unknown relation. */
export function response(overrides: object = {}) {
  return {
    documents: [
      { id: "d1", title: "Lease memo" },
      { id: "d2", title: "Lease memo" },
    ],
    entities: [
      { id: "Person:Ana", name: "Ana", type: "Person", document_id: "d1" },
      { id: "Decision:Sign the lease", name: "Sign the lease", type: "Decision", document_id: "d1" },
      { id: "Widget:Ana", name: "Ana", type: "Widget", document_id: "d2" },
    ],
    relationships: [
      { id: "r0", source: "Person:Ana", target: "Decision:Sign the lease", type: "APPROVED", quote: "Ana signed the lease.", document_id: "d1" },
      { id: "r1", source: "Widget:Ana", target: "Decision:Sign the lease", type: "FROBNICATED", quote: "It frobnicated.", document_id: "d2" },
    ],
    total_entities: 3,
    total_relationships: 2,
    withheld_entities: 0,
    withheld_relationships: 0,
    truncated: false,
    ...overrides,
  };
}
