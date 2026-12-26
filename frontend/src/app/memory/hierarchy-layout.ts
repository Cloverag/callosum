import dagre from "@dagrejs/dagre";

import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";

/**
 * The other layout: "what follows from what?" where the force layout answers "what clusters?".
 * Connections have a direction (a person approved a decision, made in a meeting), so layering by
 * it puts causes before consequences. Dagre, because a name has several parents and a tree cannot.
 *
 * It reserves space from these numbers and never measures: `MemoryNode` is at most 192px wide and
 * runs to two lines, and a smaller box here makes them overlap.
 */
const NODE_W = 196;
const NODE_H = 68;

export type Positions = Map<string, { x: number; y: number }>;

export function hierarchyLayout(
  nodes: GraphNodeData[],
  edges: GraphEdgeData[],
  /** Between the columns. A line that says what it means needs room for its words. */
  gap = 96
): Positions {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    // Top-down collapses this graph into a few very wide rows; sideways it reads as a chain.
    rankdir: "LR",
    ranksep: gap,
    nodesep: 22,
    edgesep: 12,
    marginx: 40,
    marginy: 40,
  });

  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });

  // Only edges whose endpoints both survive the current view. Clearance
  // filtering can legitimately remove one end, and dagre would silently invent a
  // node for the missing id, leaving a blank box in the picture.
  const present = new Set(nodes.map((n) => n.id));
  for (const e of edges) {
    if (present.has(e.source) && present.has(e.target)) g.setEdge(e.source, e.target);
  }

  dagre.layout(g);

  // Dagre returns centres; React Flow positions from the top-left corner.
  const out: Positions = new Map();
  for (const n of nodes) {
    const laid = g.node(n.id) as { x: number; y: number } | undefined;
    if (laid) out.set(n.id, { x: laid.x - NODE_W / 2, y: laid.y - NODE_H / 2 });
  }
  return out;
}
