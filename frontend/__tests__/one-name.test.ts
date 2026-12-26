import { awaitsOutcome, decisionState, stanceLabel, type Decision } from "@/lib/decisions";
import { joinAliases, sentence, type GraphView } from "@/lib/graph";

const node = (id: string, label: string) => ({ id, label, type: "Person", documentId: "d", document: "", degree: 1 });
const edge = (id: string, source: string, relation: string, target: string) => ({ id, source, target, sourceLabel: source, targetLabel: target, relation, quote: "q", documentId: "d", document: "" });
const view = (edges: ReturnType<typeof edge>[], ids = ["raj", "r", "malhotra", "plan"]) =>
  ({ nodes: ids.map((id) => node(id, id.toUpperCase())), edges }) as unknown as GraphView;

it("draws the names a person joined as one, with all that any of them is joined to", () => {
  const out = joinAliases(view([edge("1", "raj", "ALIAS_OF", "malhotra"), edge("2", "r", "ALIAS_OF", "raj"), edge("3", "r", "APPROVED", "plan")]));
  expect(out.nodes.map((n) => [n.label, n.also, n.degree])).toEqual([["MALHOTRA", ["RAJ", "R"], 1], ["PLAN", [], 1]]);
  expect(out.edges).toMatchObject([{ id: "3", source: "malhotra", sourceLabel: "MALHOTRA", target: "plan" }]);
});

it("keeps a name whose main name is not readable, and does not go round in a ring", () => {
  expect(joinAliases(view([edge("1", "raj", "ALIAS_OF", "secret")], ["raj"])).nodes).toHaveLength(1);
  expect(joinAliases(view([edge("1", "raj", "ALIAS_OF", "r"), edge("2", "r", "ALIAS_OF", "raj")], ["raj", "r"])).nodes).toHaveLength(2);
});

it("leaves no double negative", () => {
  expect(sentence("Marcus", "OPPOSED", "Reject Model B")).toBe("Marcus opposed rejecting Model B");
  expect(sentence("Marcus", "OPPOSED", "Hire a CFO")).toBe("Marcus opposed “Hire a CFO”");
  expect(stanceLabel("SUPPORTED", "Reject Model B")).toBe("For rejecting it");
  expect(stanceLabel("SUPPORTED", "Hire a CFO")).toBe("Backed it");
});

it("asks for an outcome only once the board has met", () => {
  const d = { status: "proposed", meeting_id: "m" } as Decision;
  const at = (days: number) => [{ id: "m", scheduled_start: new Date(Date.now() + days * 86_400_000).toISOString() }];
  expect([awaitsOutcome(d, at(7)), awaitsOutcome(d, at(-1)), awaitsOutcome(d, [])]).toEqual([false, true, true]);
});

it("says that a passed decision was replaced, and leaves the others as they are", () => {
  const d = (status: string) => ({ status }) as Decision;
  expect(decisionState(d("approved"), true)).toEqual({ label: "Passed, later replaced", tone: "neutral" });
  expect([decisionState(d("approved"), false).label, decisionState(d("proposed"), true).label]).toEqual(["Passed", "Proposed"]);
});
