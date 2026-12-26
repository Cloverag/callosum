// What the graph is made of — entity types and relation types, counted.
//
// Computed from the graph the page is showing, so the two cannot disagree.

import { nodeTypeLabel, type GraphView } from "./graph";

export type Distribution = {
  /** Stable key used to filter the graph. */
  key: string;
  label: string;
  count: number;
};

/** Entity types, largest first. */
export function entityTypeDistribution(view: GraphView): Distribution[] {
  const counts = new Map<string, number>();
  for (const n of view.nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
  return [...counts.entries()]
    .map(([key, count]) => ({
      key,
      label: nodeTypeLabel(key),
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Relation types, largest first.
 *
 * Sorted by count rather than grouped by meaning: what the record actually holds
 * is the finding.
 */
export function relationTypeDistribution(view: GraphView): Distribution[] {
  const counts = new Map<string, number>();
  for (const e of view.edges) counts.set(e.relation, (counts.get(e.relation) ?? 0) + 1);
  return [...counts.entries()]
    .map(([key, count]) => ({ key, label: key, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
