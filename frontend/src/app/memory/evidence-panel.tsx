"use client";

import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { nodeTypeLabel, type GraphEdgeData, type GraphView } from "@/lib/graph";

/**
 * Evidence for the selected node. This is the thesis made operable: every edge
 * shows the verbatim quote that was located in the source, because an edge that
 * could not produce one does not exist in the graph at all.
 */
export function EvidencePanel({
  view,
  selected,
}: {
  view: GraphView;
  selected: string | null;
}) {
  const node = view.nodes.find((n) => n.id === selected) ?? null;
  const edges = useMemo(
    () =>
      selected
        ? view.edges.filter((e) => e.source === selected || e.target === selected)
        : [],
    [view.edges, selected]
  );

  if (!node) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-sm text-muted-foreground">Select a node</p>
        <p className="max-w-[22rem] text-xs text-subtle-foreground">
          Tab to an entity to read every relationship touching it, with the
          verbatim quote each edge was extracted from. Hover and tap on an edge
          are pointer shortcuts; this panel is the keyboard path. Edges are not
          tab stops — forty of them between the nodes would be worse.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-border px-5 py-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">
          {nodeTypeLabel(node.type)}
        </div>
        <h3 className="mt-1 text-base font-semibold text-foreground">{node.label}</h3>
        <p className="mt-2 text-xs text-subtle-foreground">
          Extracted from <span className="text-muted-foreground">{node.document}</span>
        </p>
      </div>

      <div className="px-5 py-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">
          {edges.length} relationship{edges.length === 1 ? "" : "s"}
        </div>

        <ul className="mt-3 flex flex-col gap-3">
          {edges.map((e) => (
            <EvidenceItem key={e.id} edge={e} from={node.id} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function EvidenceItem({ edge, from }: { edge: GraphEdgeData; from: string }) {
  const outgoing = edge.source === from;
  const other = outgoing ? edge.targetLabel : edge.sourceLabel;

  return (
    <li className="rounded-[12px] border border-border bg-surface-raised p-3">
      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm">
        <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-accent-emphasis">
          {edge.relation}
        </span>
        <span className="text-subtle-foreground">{outgoing ? "→" : "←"}</span>
        <span className="font-medium text-foreground">{other}</span>
      </div>

      {edge.quote && (
        <blockquote className="mt-2 rounded-[8px] bg-surface-sunken px-3 py-2 text-xs italic text-muted-foreground">
          “{edge.quote}”
        </blockquote>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="truncate text-[11px] text-subtle-foreground">{edge.document}</span>
        <Badge tone="success">Verified</Badge>
      </div>
    </li>
  );
}
