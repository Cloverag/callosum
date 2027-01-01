import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";

import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";
import { unstack } from "./unstack";

/** Where the map's names go. No React and no page, so a worker can run it. */

export type SimNode = SimulationNodeDatum & { id: string; degree: number };
type SimLink = SimulationLinkDatum<SimNode>;

/**
 * Tuned for about 40 names. COLLIDE matters most: these are boxes up to 192px wide, not the dots
 * d3 assumes, and a smaller radius lets them overlap while the layout reports itself settled.
 */
const CHARGE = -420;
const LINK_DISTANCE = 130;
const COLLIDE_RADIUS = 104;
/** Gentle pull to origin so disconnected components cannot drift off-screen. Stronger sideways: the map is nearly square. */
const GRAVITY = 0.11;

export function simulationOf(simNodes: SimNode[], edges: GraphEdgeData[]) {
  const index = new Map(simNodes.map((n) => [n.id, n]));
  // An edge naming a node the current view filtered out would throw inside
  // forceLink. Clearance filtering can legitimately produce exactly that, so
  // drop such edges instead of letting the layout crash the page.
  const simLinks: SimLink[] = edges
    .filter((e) => index.has(e.source) && index.has(e.target))
    .map((e) => ({ source: index.get(e.source)!, target: index.get(e.target)! }));

  return forceSimulation(simNodes)
    .force("charge", forceManyBody().strength(CHARGE).distanceMax(700))
    .force(
      "link",
      forceLink<SimNode, SimLink>(simLinks)
        .id((d) => d.id)
        // Hubs get longer edges so their spokes have room to fan out instead
        // of crushing together around a high-degree node.
        .distance((l) => {
          const s = l.source as SimNode;
          const t = l.target as SimNode;
          return LINK_DISTANCE + Math.min(s.degree, t.degree) * 4;
        })
        .strength(0.32)
    )
    .force("collide", forceCollide<SimNode>().radius(COLLIDE_RADIUS).strength(0.9))
    .force("center", forceCenter(0, 0))
    .force("x", forceX(0).strength(GRAVITY * 2.6))
    .force("y", forceY(0).strength(GRAVITY))
    .alpha(1)
    .alphaDecay(0.022)
    .stop();
}

/** The settled map: the same graph always gives the same picture. Takes most of a second for some 250 names. */
export function arrange(nodes: GraphNodeData[], edges: GraphEdgeData[]): SimNode[] {
  // Seed on a ring rather than at the origin, so the start is the same every time.
  const radius = 60 + nodes.length * 9;
  const simNodes: SimNode[] = nodes.map((n, i) => {
    const angle = (i / nodes.length) * Math.PI * 2;
    return { id: n.id, degree: n.degree, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  simulationOf(simNodes, edges).tick(300);
  unstack(simNodes);
  return simNodes;
}
