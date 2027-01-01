/** The map is arranged beside the page. It must become ready with the worker's answer, and without a worker. */
import { act, renderHook } from "@testing-library/react";
import { arrange } from "../src/app/memory/arrange";
import { useForceLayout } from "../src/app/memory/force-layout";
import type { GraphEdgeData, GraphNodeData } from "../src/lib/graph";

// d3-force is an ES module that Jest cannot load here; the arranging itself is not what this is about.
jest.mock("../src/app/memory/arrange", () => {
  const simulation: Record<string, unknown> = { stop: jest.fn() };
  simulation.alpha = simulation.on = () => simulation;
  return { simulationOf: () => simulation, arrange: (all: { id: string }[]) => all.map((n, i) => ({ ...n, x: i * 100, y: 0 })) };
});

const nodes = ["a", "b"].map((id): GraphNodeData => ({ id, label: id, type: "Person", documentId: "d", document: "Minutes", degree: 1 }));
const edges = [{ id: "e", source: "a", target: "b" }] as GraphEdgeData[];

let worker: { onmessage?: (e: unknown) => void; onerror?: () => void; postMessage: jest.Mock; terminate: jest.Mock };
const before = globalThis.Worker;
beforeEach(() => {
  globalThis.Worker = jest.fn(() => (worker = { postMessage: jest.fn(), terminate: jest.fn() })) as unknown as typeof Worker;
});
afterEach(() => void (globalThis.Worker = before));

it.each([
  ["answers", () => worker.onmessage!({ data: arrange(nodes, edges) })],
  ["cannot start", () => worker.onerror!()],
])("is ready, with names apart, when the worker %s", (_, settle) => {
  const { result, unmount } = renderHook(() => useForceLayout(nodes, edges));
  expect(worker.postMessage).toHaveBeenCalledWith({ nodes, edges });
  expect(result.current.ready).toBe(false);
  act(settle);
  expect(result.current.ready).toBe(true);
  expect(result.current.positionOf("a")).not.toEqual(result.current.positionOf("b"));
  expect(worker.terminate).toHaveBeenCalled();
  unmount();
});
