"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";

import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";

/**
 * A live force layout: names repel, connections pull, and dragging one re-heats the rest. A
 * dropped name floats back instead of staying pinned. Positions are computed from the graph, so
 * they cannot disagree with it.
 */

type SimNode = SimulationNodeDatum & { id: string; degree: number };
type SimLink = SimulationLinkDatum<SimNode>;

export type Positioned = { x: number; y: number };

/**
 * Tuned for about 40 names. COLLIDE matters most: these are boxes up to 192px wide, not the dots
 * d3 assumes, and a smaller radius lets them overlap while the layout reports itself settled.
 */
const CHARGE = -420;
const LINK_DISTANCE = 130;
const COLLIDE_RADIUS = 104;
/** A name is some four times as wide as it is tall, so the layout is worked out in circles and then pressed flat. */
const FLAT = 0.55;
/** Gentle pull to origin so disconnected components cannot drift off-screen. */
const GRAVITY = 0.11;

export function useForceLayout(
  nodes: GraphNodeData[],
  edges: GraphEdgeData[],
  /** Fired once for each graph, when its layout has settled: only then is its size known. */
  onFirstSettle?: () => void,
  /** False while the hierarchy layout owns the positions. */
  enabled = true
) {
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const byId = useRef<Map<string, SimNode>>(new Map());
  // Ticks mutate the simulation's own node objects in place; this counter is the
  // only thing React needs in order to re-read them. Copying 34 positions into
  // state on every one of ~300 ticks would be pure garbage.
  const [tick, setTick] = useState(0);
  // Held in a ref so a caller passing an inline arrow does not restart the
  // simulation on every render.
  const settleCb = useRef(onFirstSettle);
  // eslint-disable-next-line react-hooks/refs -- pre-existing, left as-is: latest-callback ref, so an inline arrow does not restart the simulation.
  settleCb.current = onFirstSettle;

  useEffect(() => {
    if (!enabled || nodes.length === 0) return;
    // Seed on a ring rather than at the origin. d3 seeds in a phyllotaxis spiral
    // when x/y are undefined, which is fine, but an explicit deterministic ring
    // means the first painted frame is already legible instead of a single blob
    // that explodes outward.
    const radius = 60 + nodes.length * 9;
    const simNodes: SimNode[] = nodes.map((n, i) => {
      const angle = (i / nodes.length) * Math.PI * 2;
      return {
        id: n.id,
        degree: n.degree,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      };
    });

    const index = new Map(simNodes.map((n) => [n.id, n]));
    byId.current = index;

    // An edge naming a node the current view filtered out would throw inside
    // forceLink. Clearance filtering can legitimately produce exactly that, so
    // drop such edges instead of letting the layout crash the page.
    const simLinks: SimLink[] = edges
      .filter((e) => index.has(e.source) && index.has(e.target))
      .map((e) => ({ source: index.get(e.source)!, target: index.get(e.target)! }));

    const sim = forceSimulation(simNodes)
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
      .force("x", forceX(0).strength(GRAVITY))
      .force("y", forceY(0).strength(GRAVITY))
      .alpha(1)
      .alphaDecay(0.022)
      .stop();
    // Settled before it is shown: a graph still flying apart cannot be read, or framed.
    // shortcut: runs in one go, some 50 ms for 40 names; move it to a worker if a graph of hundreds stutters.
    sim.tick(300);
    sim.alpha(0).on("tick", () => setTick((t) => t + 1));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the positions live outside React; this is how it hears of them.
    setTick((t) => t + 1);
    settleCb.current?.();

    simRef.current = sim;
    return () => {
      sim.stop();
      simRef.current = null;
    };
  }, [nodes, edges, enabled]);

  const positionOf = useCallback((id: string): Positioned => {
    const n = byId.current.get(id);
    return { x: n?.x ?? 0, y: (n?.y ?? 0) * FLAT };
  }, []);

  /** Pin under the cursor and keep the simulation warm while dragging. */
  const onDragStart = useCallback((id: string) => {
    const n = byId.current.get(id);
    if (!n) return;
    simRef.current?.alphaTarget(0.3).restart();
    n.fx = n.x;
    n.fy = n.y;
  }, []);

  const onDrag = useCallback((id: string, p: Positioned) => {
    const n = byId.current.get(id);
    if (!n) return;
    n.fx = p.x;
    n.fy = p.y / FLAT;
  }, []);

  const onDragStop = useCallback((id: string) => {
    const n = byId.current.get(id);
    if (!n) return;
    simRef.current?.alphaTarget(0);
    n.fx = null;
    n.fy = null;
  }, []);

  // `tick` is returned so callers can depend on it. Without that the consuming
  // `useMemo` keeps its first result — every node at (0, 0) — while the
  // simulation runs correctly and invisibly underneath. Nothing renders wrong;
  // nothing renders at all.
  return useMemo(
    () => ({ tick, positionOf, onDragStart, onDrag, onDragStop }),
    [tick, positionOf, onDragStart, onDrag, onDragStop]
  );
}
