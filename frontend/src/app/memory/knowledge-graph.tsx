"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MarkerType,
  Panel,
  useNodesState,
  Handle,
  Position,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { X } from "lucide-react";
import { nodeTypeLabel, type GraphNodeData, type GraphView } from "@/lib/graph";
import { cn } from "@/lib/utils";
import { useForceLayout } from "./force-layout";
import { hierarchyLayout } from "./hierarchy-layout";
import { Proof, relation } from "./proof";

/**
 * How the graph is framed. It never opens smaller than full size, so every name can be read;
 * a graph larger than the pane is moved around instead, and the controls show all of it.
 * The padding is a string because a bare number is pixels since React Flow 13.
 */
const FIT = { padding: "8%", minZoom: 1, maxZoom: 1.25 } as const;

export type LayoutMode = "force" | "hierarchy";

type NodePayload = { node: GraphNodeData; state: "normal" | "focus" | "dim" } & Record<
  string,
  unknown
>;

/**
 * A name. Its kind is written, not coloured: violet marks a decision and blue marks what is
 * chosen. The more connections it has, the larger it is.
 */
function MemoryNode({ data }: NodeProps<Node<NodePayload>>) {
  const { node, state } = data;
  const isDecision = node.type === "Decision";
  const size = Math.min(18, 14 + node.degree * 0.5);

  return (
    <div
      className={cn(
        "rounded-(--radius-control) border bg-surface-raised px-3 py-1.5 text-center shadow-card",
        state === "dim" && "opacity-25",
        state === "focus"
          ? "border-accent ring-2 ring-accent-border"
          : isDecision
            ? "border-memory-emphasis/45 bg-memory-subtle"
            : "border-border"
      )}
      style={{ maxWidth: 192 }}
    >
      {/* Both handles sit at the node's centre and are invisible, so edges are
          drawn centre-to-centre like a proper node-link diagram. */}
      <Handle
        type="target"
        position={Position.Top}
        style={{ left: "50%", top: "50%", opacity: 0, pointerEvents: "none" }}
      />
      <Handle
        type="source"
        position={Position.Top}
        style={{ left: "50%", top: "50%", opacity: 0, pointerEvents: "none" }}
      />
      <div
        className={cn(
          "font-medium leading-tight break-words",
          isDecision ? "text-memory-emphasis" : "text-foreground"
        )}
        style={{ fontSize: size }}
      >
        {node.label}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">
        {nodeTypeLabel(node.type)}
      </div>
    </div>
  );
}

const nodeTypes = { memory: MemoryNode };

/** What the graph is narrowed to. One filter at a time; a chosen name replaces it. */
export type GraphFocus =
  | { kind: "document"; value: string }
  | { kind: "entityType"; value: string }
  | { kind: "relation"; value: string };

export function KnowledgeGraph({
  view,
  onSelect,
  selected,
  focus = null,
}: {
  view: GraphView;
  onSelect: (id: string | null) => void;
  selected: string | null;
  focus?: GraphFocus | null;
}) {
  /** Which edges the active filter is about — drives both lighting and labels. */
  const focusEdges = useMemo(() => {
    if (!focus) return null;
    const set = new Set<string>();
    for (const e of view.edges) {
      const hit =
        focus.kind === "document"
          ? e.documentId === focus.value
          : focus.kind === "relation"
            ? e.relation === focus.value
            : false;
      if (hit) set.add(e.id);
    }
    return set;
  }, [focus, view.edges]);

  const neighbours = useMemo(() => {
    if (selected) {
      const set = new Set<string>([selected]);
      for (const e of view.edges) {
        if (e.source === selected) set.add(e.target);
        if (e.target === selected) set.add(e.source);
      }
      return set;
    }
    if (!focus) return null;

    const set = new Set<string>();
    if (focus.kind === "entityType") {
      for (const n of view.nodes) if (n.type === focus.value) set.add(n.id);
      return set;
    }
    if (focus.kind === "document") {
      for (const n of view.nodes) if (n.documentId === focus.value) set.add(n.id);
    }
    // An edge matched by the filter also lights the entities it joins, even when
    // those were introduced elsewhere — otherwise a relationship would appear to
    // connect nothing.
    for (const e of view.edges) {
      if (focusEdges?.has(e.id)) {
        set.add(e.source);
        set.add(e.target);
      }
    }
    return set;
  }, [selected, focus, focusEdges, view.edges, view.nodes]);

  // Positions come from a live simulation or from dagre; the data carries none.
  const rf = useRef<ReactFlowInstance<Node<NodePayload>, Edge> | null>(null);
  const [mode, setMode] = useState<LayoutMode>("force");
  /** The line under the cursor, or the one that was tapped. */
  const [hovered, setHovered] = useState<string | null>(null);

  const refit = useCallback(() => {
    rf.current?.fitView(FIT);
  }, []);

  const layout = useForceLayout(view.nodes, view.edges, refit, mode === "force");

  // `useForceLayout` frames the graph once, so a pane that changes size later (a phone turned,
  // the assistant opened) has to be framed again. Debounced, or a drag would do it every frame.
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [narrowPane, setNarrowPane] = useState(false);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(([entry]) => {
      setNarrowPane(entry.contentRect.width < 640);
      clearTimeout(t);
      t = setTimeout(refit, 160);
    });
    ro.observe(el);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [refit]);

  // Recomputed only when the graph or the mode changes: dagre is deterministic,
  // so the layered picture is stable across renders without being baked anywhere.
  const ranked = useMemo(
    () => (mode === "hierarchy" ? hierarchyLayout(view.nodes, view.edges) : null),
    [mode, view.nodes, view.edges]
  );

  // Dagre lands in one shot. The simulation has to spread first, and keeps the old zoom until it has.
  useEffect(() => {
    const timers =
      mode === "hierarchy"
        ? [setTimeout(refit, 60)]
        : [setTimeout(refit, 900), setTimeout(refit, 2200)];
    return () => timers.forEach(clearTimeout);
  }, [mode, ranked, refit]);

  // Something chosen outside the canvas may lie outside the pane too.
  const pickedHere = useRef<string | null>(null);
  useEffect(() => {
    if (!neighbours || (selected && selected === pickedHere.current)) return;
    rf.current?.fitView({ ...FIT, nodes: (selected ? [selected] : [...neighbours]).map((id) => ({ id })) });
  }, [neighbours, selected]);

  // React Flow owns the nodes and measures them through `onNodesChange`; the layouts write only
  // `position`. Dropping its changes leaves every node unmeasured, and the graph off screen.
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodePayload>>([]);

  useEffect(() => {
    setNodes(
      view.nodes.map((n) => ({
        id: n.id,
        type: "memory",
        position: { x: 0, y: 0 },
        data: { node: n, state: "normal" } as NodePayload,
      }))
    );
  }, [view.nodes, setNodes]);

  useEffect(() => {
    setNodes((current) =>
      current.map((n) => ({ ...n, position: ranked?.get(n.id) ?? layout.positionOf(n.id) }))
    );
  }, [layout.tick, ranked, layout, setNodes]);

  useEffect(() => {
    setNodes((current) =>
      current.map((n) => ({
        ...n,
        data: {
          ...n.data,
          state: !neighbours ? "normal" : neighbours.has(n.id) ? "focus" : "dim",
        } as NodePayload,
      }))
    );
  }, [neighbours, setNodes]);

  const edges: Edge[] = useMemo(
    () =>
      view.edges.map((e) => {
        const matched = focusEdges?.has(e.id) ?? false;
        const lit =
          selected !== null || !focus
            ? !neighbours || (neighbours.has(e.source) && neighbours.has(e.target))
            : focus.kind === "entityType"
              ? neighbours!.has(e.source) && neighbours!.has(e.target)
              : matched;
        const onPath =
          selected !== null ? e.source === selected || e.target === selected : matched;
        const isHovered = hovered === e.id;
        // Emphasised whenever it is on the selected path OR under the cursor.
        const hot = onPath || isHovered;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: "straight",
          interactionWidth: 30, // a thin line is hard to point at
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: hot ? "var(--accent)" : "var(--border-strong)",
          },
          label: hot ? relation(e.relation) : undefined,
          labelShowBg: true,
          labelBgPadding: [4, 2] as [number, number],
          labelBgStyle: { fill: "var(--surface-raised)" },
          labelStyle: {
            fill: "var(--muted-foreground)",
            fontSize: 12,
          },
          style: {
            stroke: hot ? "var(--accent)" : "var(--border-strong)",
            strokeWidth: hot ? 1.75 : 1,
            opacity: lit || isHovered ? 1 : 0.15,
          },
        };
      }),
    [view.edges, neighbours, selected, focus, focusEdges, hovered]
  );

  const hoveredEdge = view.edges.find((e) => e.id === hovered);

  const pick = (id: string | null) => {
    pickedHere.current = id;
    onSelect(id);
  };

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      // React Flow marks a node on Enter and does not call `onNodeClick`.
      onKeyDown={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node")?.dataset.id;
        if (id && ["Enter", " ", "Escape"].includes(e.key)) pick(e.key === "Escape" ? null : id);
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => {
          pick(node.id);
          setHovered(null);
        }}
        onPaneClick={() => {
          pick(null);
          setHovered(null); // a tap has no mouse-leave
        }}
        onEdgeMouseEnter={(_, edge) => setHovered(edge.id)}
        onEdgeMouseLeave={() => setHovered(null)}
        // Touch has no hover, so a tap shows and hides the same words.
        onEdgeClick={(_, edge) => setHovered((h) => (h === edge.id ? null : edge.id))}
        onNodesChange={onNodesChange}
        onInit={(instance) => {
          rf.current = instance;
        }}
        // A dropped node springs back, so following it would leave the pane on empty space.
        autoPanOnNodeDrag={false}
        nodesDraggable={mode === "force"}
        onNodeDragStart={(_, node) => layout.onDragStart(node.id)}
        onNodeDrag={(_, node) => layout.onDrag(node.id, node.position)}
        onNodeDragStop={(_, node) => layout.onDragStop(node.id)}
        fitView
        fitViewOptions={FIT}
        // React Flow 13 follows the OS colour scheme by default, putting `.dark` on
        // the flow root; that would switch on Tailwind's `dark:` inside the graph,
        // which `globals.css` binds off on purpose. Theming comes from the tokens
        // in `shadcn-compat.css`, so pin the class to light (v12's default).
        forceColorMode="light"
        // How far a reader may zoom out: enough for the whole graph, except on a phone, where
        // names at 0.3 are dust.
        minZoom={narrowPane ? 0.5 : 0.3}
        maxZoom={2}
        proOptions={{ hideAttribution: false }}
        nodesConnectable={false}
        // Forty lines between the names would bury them; the panel is the keyboard path (#211).
        edgesFocusable={false}
        // React Flow takes the outline off a node that has focus; the ring puts it back.
        className="[&_.react-flow\_\_pane]:cursor-grab [&_.react-flow\_\_node:focus-visible>div]:ring-2 [&_.react-flow\_\_node:focus-visible>div]:ring-focus"
      >
        {hoveredEdge && (
          <Panel position="bottom-center" className="!mb-3 max-w-[calc(100%-1rem)] sm:max-w-[26rem]">
            {/* Only the button takes the pointer, so the words never block the canvas. */}
            <div className="pointer-events-none relative rounded-(--radius-control) border border-border-strong bg-surface-raised p-4 pr-10">
              <button
                type="button"
                onClick={() => setHovered(null)}
                aria-label="Dismiss"
                className="pointer-events-auto absolute right-2 top-2 grid size-6 place-items-center rounded-(--radius-control) text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="size-3.5" aria-hidden />
              </button>
              <Proof edge={hoveredEdge} />
            </div>
          </Panel>
        )}
        <Panel position="top-right" className="!m-2">
          <div
            role="group"
            aria-label="Graph layout"
            className="flex overflow-hidden rounded-(--radius-control) border border-border-strong bg-surface-raised text-xs"
          >
            {(
              [
                ["force", "Clusters"],
                ["hierarchy", "Hierarchy"],
              ] as [LayoutMode, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={mode === value}
                className={cn(
                  "px-3 py-1.5 transition-colors duration-(--duration-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus",
                  mode === value
                    ? "bg-accent-subtle font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </Panel>
        <Background gap={22} size={1} color="var(--border)" />
        {/* Its last button shows the whole graph, however small. */}
        <Controls showInteractive={false} fitViewOptions={{ padding: FIT.padding }} />
      </ReactFlow>
    </div>
  );
}
