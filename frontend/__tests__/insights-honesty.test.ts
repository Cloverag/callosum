/**
 * The dashboard states only what the graph or the repository can evidence.
 *
 * It once printed five invented quotes and a set of invented percentages (CP-E audit).
 * Each figure must be counted from the graph the server sent, or be explicitly `null`.
 */

import { insightsOf } from "../src/lib/insights";
import { toGraphView } from "../src/lib/graph";
import { response } from "../test-support/graph-response";

const of = (overrides?: object) => insightsOf(toGraphView(response(overrides)));

describe("figures come from the graph the server sent", () => {
  it("quotes approved facts from it, with the document each quote is in", () => {
    expect(of().approvedFacts).toEqual([
      { id: "r0", statement: "Ana approved Sign the lease.", quote: "Ana signed the lease.", source: "Lease memo" },
    ]);
  });

  it("counts it, and ends the growth chart where the totals say", () => {
    const { memory, memoryGrowth } = of();
    expect(memory).toMatchObject({ entities: 3, edges: 2, relationTypes: 2, documents: 2, verifiedPct: 100, partial: false });
    expect(memoryGrowth.map((p) => [p.documentId, p.entities, p.edges])).toEqual([["d1", 2, 1], ["d2", 3, 2]]);
  });

  it("uses the server's totals for a graph that was cut, and does not chart part of one", () => {
    const { memory, memoryGrowth } = of({ truncated: true, total_entities: 512, total_relationships: 900 });
    expect(memory).toMatchObject({ entities: 512, edges: 900, partial: true });
    expect(memoryGrowth).toEqual([]);
  });

  it("claims no verified share for a graph with no relationships", () => {
    expect(of({ relationships: [], total_relationships: 0 }).memory.verifiedPct).toBeNull();
  });
});

describe("unmeasured figures are null, not zero and not invented", () => {
  it("keeps every one of them null", () => {
    const { readiness, pending, memory, reviewVelocity } = of();
    expect(readiness).toBeNull();
    expect(pending).toEqual({ decisionsToSign: null, docsToIngest: null });
    expect(memory.pendingReview).toBeNull();
    expect(memory.quarantined).toBeNull();
    expect(reviewVelocity).toBeNull();
  });
});
