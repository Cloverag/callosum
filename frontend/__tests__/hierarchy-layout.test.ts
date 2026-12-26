import { hierarchyLayout } from "@/app/memory/hierarchy-layout";
import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";

const node = (id: string, type: string) => ({ id, type, label: id }) as GraphNodeData;
const edge = (source: string, target: string) => ({ source, target }) as GraphEdgeData;

it("puts decisions in the middle, each person level with what they decided, and nobody on anybody", () => {
  const nodes = [node("Ana", "Person"), node("Bo", "Person"), node("Nobody's", "Person"), node("First", "Decision"), node("Second", "Decision"), node("Board", "Meeting"), node("Task", "ActionItem")];
  const at = hierarchyLayout(nodes, [edge("Ana", "Second"), edge("Bo", "First"), edge("Second", "Board"), edge("Task", "First")]);
  const x = (id: string) => at.get(id)!.x;
  const y = (id: string) => at.get(id)!.y;
  expect(x("Ana")).toBeLessThan(x("First"));
  expect(x("Task")).toBeGreaterThan(x("First"));
  expect([y("Bo") < y("Ana"), y("Ana") < y("Nobody's"), y("Task") < y("Board")]).toEqual([true, true, true]);
  expect(new Set([...at.values()].map((p) => `${p.x} ${p.y}`)).size).toBe(nodes.length);
});
