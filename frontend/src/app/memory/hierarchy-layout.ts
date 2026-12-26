import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";

export type Positions = Map<string, { x: number; y: number }>;

/** A name is at most this wide and runs to two lines and its kind; less room and they overlap. */
const NODE_W = 196;
const STEP = 82;

/** People, what they decided, and all that belongs to it. */
const column = (n: GraphNodeData) => (n.type === "Person" ? 0 : n.type === "Decision" ? 1 : 2);

/**
 * The other layout: "who decided what, and what came of it?" where the map answers "what clusters?".
 * Three columns with the decisions in the middle. Nearly every line then runs between neighbouring columns,
 * and each name stands level with the decisions it is joined to, so few lines cross.
 */
export function hierarchyLayout(nodes: GraphNodeData[], edges: GraphEdgeData[], /** Between the columns. A line that says what it means needs room for its words. */ gap = 96): Positions {
  const columns = [0, 1, 2].map((c) => nodes.filter((n) => column(n) === c));
  const tall = Math.max(...columns.map((c) => c.length)) * STEP;
  const out: Positions = new Map();
  const place = (c: number, names: GraphNodeData[]) => names.forEach((n, i) => out.set(n.id, { x: c * (NODE_W + gap), y: ((i + 0.5) * tall) / names.length }));
  place(1, columns[1]);
  const level = (n: GraphNodeData) => {
    const at = edges.flatMap((e) => (e.source === n.id ? [e.target] : e.target === n.id ? [e.source] : [])).flatMap((id) => out.get(id)?.y ?? []);
    return at.length ? at.reduce((a, b) => a + b, 0) / at.length : tall; // joined to no decision: last
  };
  for (const c of [0, 2]) {
    const levels = new Map(columns[c].map((n) => [n.id, level(n)]));
    place(c, columns[c].sort((a, b) => levels.get(a.id)! - levels.get(b.id)!));
  }
  return out;
}
