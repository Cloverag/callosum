"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Simulation } from "d3-force";

import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";
import { arrange, simulationOf, type SimNode } from "./arrange";
import { FLAT } from "./unstack";

/**
 * A live force layout: names repel, connections pull, and dragging one re-heats the rest. A
 * dropped name floats back instead of staying pinned. Positions are computed from the graph, so
 * they cannot disagree with it.
 */

export type Positioned = { x: number; y: number };

export function useForceLayout(nodes: GraphNodeData[], edges: GraphEdgeData[]) {
  const simRef = useRef<Simulation<SimNode, undefined> | null>(null);
  const byId = useRef<Map<string, SimNode>>(new Map());
  // Ticks mutate the simulation's own node objects in place; this counter is the
  // only thing React needs in order to re-read them. Copying 34 positions into
  // state on every one of ~300 ticks would be pure garbage.
  const [tick, setTick] = useState(0);
  /** The graph whose positions are here. */
  const [arranged, setArranged] = useState<GraphNodeData[] | null>(null);

  // Worked out once for each graph, as soon as it is here, whichever layout is on screen: the map of
  // every name is then ready before it is asked for. Settled before it is shown: a graph still flying
  // apart cannot be read, or framed.
  useEffect(() => {
    if (nodes.length === 0) return;
    const take = (simNodes: SimNode[]) => {
      byId.current = new Map(simNodes.map((n) => [n.id, n]));
      simRef.current = simulationOf(simNodes, edges)
        .alpha(0)
        .on("tick", () => setTick((t) => t + 1));
      setArranged(nodes);
      setTick((t) => t + 1);
    };
    const worker = new Worker(new URL("./arrange.worker.ts", import.meta.url));
    worker.onmessage = (e: MessageEvent<SimNode[]>) => {
      take(e.data);
      worker.terminate();
    };
    // A worker that cannot start (a release took its file away) must not leave the map empty.
    worker.onerror = () => {
      take(arrange(nodes, edges));
      worker.terminate();
    };
    worker.postMessage({ nodes, edges });
    return () => {
      worker.terminate();
      simRef.current?.stop();
      simRef.current = null;
    };
  }, [nodes, edges]);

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
  const ready = arranged === nodes;
  return useMemo(
    () => ({ tick, ready, positionOf, onDragStart, onDrag, onDragStop }),
    [tick, ready, positionOf, onDragStart, onDrag, onDragStop]
  );
}
