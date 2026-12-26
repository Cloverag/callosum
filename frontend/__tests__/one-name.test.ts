import { differOnlyByNumber } from "../src/lib/api";
import { awaitsOutcome, decisionState, stanceLabel, type Decision } from "@/lib/decisions";
import { joinAliases, saidOtherwise, sentence, unrecorded, type GraphView } from "@/lib/graph";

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

it("names what a meeting's documents hold and nobody recorded", () => {
  const edge = (id: string, source: string, relation: string, target: string, documentId: string) => ({ id, source, sourceLabel: source, relation, target, targetLabel: target, documentId, quote: "q", document: "T" });
  const view = {
    nodes: [{ id: "Ana", type: "Person" }, { id: "Reconcile", type: "ActionItem" }, { id: "Germany", type: "Topic" }, { id: "Ship it", type: "Decision" }],
    edges: [edge("1", "Ship it", "MADE_IN", "Board 14", "d1"), edge("2", "Hire", "MADE_IN", "Board 13", "d2"), edge("3", "Ana", "OWNS", "Reconcile", "d1"), edge("4", "Ana", "OWNS", "Germany", "d1"), edge("5", "Ana", "OWNS", "Reconcile", "d2")],
  } as unknown as GraphView;
  const left = unrecorded(view, "Board 14", [], []);
  expect(left.decisions.map((e) => e.id)).toEqual(["1"]);
  expect(left.work).toEqual([expect.objectContaining({ task: "Reconcile", owner: "Ana" })]);
  const none = unrecorded(view, "Board 14", ["ship it"], ["reconcile"]);
  expect(none.decisions.length + none.work.length).toBe(0);
});

it("says who took a side on a decision nobody recorded", () => {
  const all = view([{ ...edge("1", "Ship it", "MADE_IN", "Board 14") }, edge("2", "Rajesh", "APPROVED", "Ship it"), edge("3", "Ana", "APPROVED", "Something else")]);
  expect(unrecorded(all, null, [], []).sides.map((e) => e.sourceLabel)).toEqual(["Rajesh"]);
  expect(unrecorded(all, null, ["ship it"], []).sides).toEqual([]);
});

it("notices when a vote is not what the person said, and nothing more", () => {
  const all = view([edge("1", "Marcus", "SUPPORTED", "Adopt it"), edge("2", "Ana", "OPPOSED", "Adopt it"), edge("3", "Raj", "OPPOSED", "Adopt it"), edge("4", "Raj", "APPROVED", "Adopt it"), edge("5", "Tom", "ABOUT", "Adopt it")]);
  const found = (who: string, vote: string) => saidOtherwise(all, "adopt it", who, vote)?.side ?? null;
  expect([found("Marcus", "abstain"), found("Marcus", "against"), found("Ana", "for")]).toEqual(["for", "for", "against"]);
  expect([found("Marcus", "for"), found("Marcus", "recused"), found("Raj", "for"), found("Tom", "against"), found("Nobody", "for")]).toEqual([null, null, null, null, null]);
});

it("does not ask whether two numbered things are one", () => {
  expect([["Board Meeting 12", "Board Meeting 13"], ["Q1 2027 board", "Q2 2027 board"], ["Room 1", "room 12b"]].map(([a, b]) => differOnlyByNumber(a, b))).toEqual([true, true, false]);
  expect([["FY27 plan", "FY2027 plan"], ["Raj Patel", "Rajesh Patel"], ["Plan 7", "plan 7"]].map(([a, b]) => differOnlyByNumber(a, b))).toEqual([false, false, false]);
});
