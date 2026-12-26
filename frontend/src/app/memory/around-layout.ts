import type { GraphNodeData } from "@/lib/graph";
import type { Positions } from "./hierarchy-layout";

/** Room for a name of two lines and its kind, and for the word on the line that leads to it. */
const WIDE = 192;
const TALL = 68;
const ACROSS = 330;

/**
 * One name in the middle and what it is joined to round it, on a ring as wide as a page. Placed by
 * hand rather than by force, so no box lies on another and no line runs behind a third name.
 */
export function aroundLayout(centre: string, nodes: GraphNodeData[]): Positions {
  const others = nodes.filter((n) => n.id !== centre);
  // Two columns, left and right, each spread down the page; a few go above and below.
  const right = others.filter((_, i) => i % 2 === 0);
  const left = others.filter((_, i) => i % 2 === 1);
  const out: Positions = new Map([[centre, { x: 0, y: 0 }]]);
  for (const [side, column] of [[1, right], [-1, left]] as const) {
    const step = Math.max(TALL + 28, 110);
    column.forEach((n, i) => {
      const y = (i - (column.length - 1) / 2) * step;
      // The ends of a column lean in, which makes a ring of it.
      const lean = column.length > 1 ? Math.abs(i - (column.length - 1) / 2) / ((column.length - 1) / 2) : 0;
      out.set(n.id, { x: side * (ACROSS - (column.length > 2 ? lean * (ACROSS - WIDE * 0.95) * 0.5 : 0)), y });
    });
  }
  return out;
}
