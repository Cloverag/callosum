"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Network } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { Skeleton } from "@/components/vendor/skeleton";
import { graphApi, nodeTypeLabel, type GraphView } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { entityTypeDistribution, relationTypeDistribution } from "@/lib/graph-stats";
import { EvidencePanel } from "./evidence-panel";
import type { GraphFocus } from "./knowledge-graph";
import { ProvenanceTimeline } from "./provenance-timeline";
import { OntologyBars } from "./ontology-bars";

/** The graph library is most of this page's weight. Loaded here, no other page prefetches it. */
const KnowledgeGraph = dynamic(() => import("./knowledge-graph").then((m) => m.KnowledgeGraph), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

/**
 * Institutional Memory — the verified knowledge graph itself.
 *
 * Every other surface in the product reports *about* the graph. This one is the
 * graph, each relationship carrying the verbatim quote it came from. The server filters
 * it to the reader's clearance and says how much it held back.
 */
export default function MemoryPage() {
  const [view, setView] = useState<GraphView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<GraphFocus | null>(null);

  useEffect(() => {
    let live = true;
    graphApi.get().then(
      (v) => live && setView(v),
      (e) => live && setError(asApiError(e))
    );
    return () => {
      live = false;
    };
  }, []);

  /** Selecting a node answers a more specific question than any filter, so it
   *  clears the filter rather than compounding with it. */
  const selectNode = (id: string | null) => {
    setSelected(id);
    if (id) setFocus(null);
  };

  /** Applying a filter is a different question from the open node, so it drops
   *  the selection. Only one thing narrows the canvas at a time. */
  const applyFocus = (next: GraphFocus | null) => {
    setFocus(next);
    setSelected(null);
  };

  const entityTypes = view ? entityTypeDistribution(view) : [];
  const relationTypes = view ? relationTypeDistribution(view) : [];

  const withheld = (view?.withheldNodes ?? 0) + (view?.withheldEdges ?? 0);

  const header = (
    <PageHeader
      title="Institutional Memory"
      description="Every relationship carries the quote it came from. No quote, no edge."
      icon={<Network />}
    />
  );
  const withheldBadge = view && withheld > 0 && (
    <Badge tone="warning">
      {view.withheldNodes} entit{view.withheldNodes === 1 ? "y" : "ies"} and {view.withheldEdges}{" "}
      relationship{view.withheldEdges === 1 ? "" : "s"} withheld
    </Badge>
  );

  if (error || view?.nodes.length === 0) {
    return (
      <div className="p-8">
        {header}
        <div className="mt-6">
          {error ? (
            <LoadFailed what="Institutional memory" error={error} />
          ) : (
            <Card className="p-10 text-center">
              <p className="text-sm text-foreground">
                {withheld > 0 ? "Nothing here is readable at your clearance." : "No approved facts yet."}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {withheldBadge ||
                  "File a document. What is found in it appears here once someone approves it under Facts to approve."}
              </p>
            </Card>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="p-8">
      {header}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {view ? (
          <>
            <span>
              <span className="tabular-nums text-foreground">{view.nodes.length}</span> entities
            </span>
            <span aria-hidden className="text-border-strong">·</span>
            <span>
              <span className="tabular-nums text-foreground">{view.edges.length}</span> relationships
            </span>
            {withheldBadge}
          </>
        ) : (
          <span className="text-subtle-foreground">Reading the graph…</span>
        )}
      </div>

      {withheld > 0 && (
        <p className="mt-2 max-w-[62ch] text-xs text-subtle-foreground">
          Withheld means the source is above your clearance, or is not on record. Only the
          count is shown.
        </p>
      )}

      {view?.truncated && (
        <p role="status" className="mt-2 max-w-[62ch] text-xs text-subtle-foreground">
          This graph is too large to draw whole. Showing {view.nodes.length} of{" "}
          {view.totalNodes} entities, the best connected first, and {view.edges.length} of{" "}
          {view.totalEdges} relationships.
        </p>
      )}

      {/* Stacked, not side-by-side. The shell already spends 248px on the sidebar
          and 368px on the AI rail, so a two-column split left the canvas about
          215px wide — unreadable for 37 nodes. Tailwind's breakpoints measure the
          viewport, not this container, so the split looked fine at `lg:` and was
          broken in practice. Full width for the graph; evidence below it. */}
      <div className="mt-5 flex flex-col gap-5">
        {/* Grows with the viewport, never below the old fixed 30rem. A force layout of
            37 labelled boxes has to be framed by fitView, so pane height sets the zoom
            the graph opens at — at 30rem it settled around 0.45 and the labels were
            barely legible. */}
        <div className="h-[max(30rem,calc(100vh-18rem))] overflow-hidden rounded-[16px] border border-border bg-surface-raised shadow-card">
          {view ? (
            <KnowledgeGraph
              view={view}
              selected={selected}
              onSelect={selectNode}
              focus={focus}
            />
          ) : (
            <Skeleton className="h-full w-full rounded-none" />
          )}
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <aside className="max-h-[26rem] min-h-[10rem] overflow-hidden rounded-[16px] border border-border bg-surface-raised shadow-card">
            {view && <EvidencePanel view={view} selected={selected} />}
          </aside>

          <div className="max-h-[26rem] overflow-y-auto rounded-[16px] border border-border bg-surface-raised px-4 py-4 shadow-card">
            {view && (
              <ProvenanceTimeline
                view={view}
                activeDocument={focus?.kind === "document" ? focus.value : null}
                onSelectDocument={(d) =>
                  applyFocus(d ? { kind: "document", value: d } : null)
                }
                onSelectNode={selectNode}
              />
            )}
          </div>
        </div>

        {/* What the graph is made of. Two distributions, one component — the
            same comparison in both cases, so the same form. */}
        {view && (
          <div className="grid gap-5 xl:grid-cols-2">
            <div className="rounded-[16px] border border-border bg-surface-raised px-4 py-4 shadow-card">
              <OntologyBars
                title="Entity types"
                caption="What the ontology allows to exist, and how much of each the corpus actually produced."
                items={entityTypes}
                activeKey={focus?.kind === "entityType" ? focus.value : null}
                onSelect={(k) => applyFocus(k ? { kind: "entityType", value: k } : null)}
              />
            </div>
            <div className="rounded-[16px] border border-border bg-surface-raised px-4 py-4 shadow-card">
              <OntologyBars
                title="Relationship types"
                caption="How entities connect. ALIAS_OF is identity resolution; SUPERSEDES is a decision reversing an earlier one."
                items={relationTypes}
                activeKey={focus?.kind === "relation" ? focus.value : null}
                onSelect={(k) => applyFocus(k ? { kind: "relation", value: k } : null)}
              />
            </div>
          </div>
        )}
      </div>

      {/* A canvas is not reachable without a pointer and sight. The same graph,
          as text, so the evidence is available to everyone. */}
      {view && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface">
            View the graph as a list
          </summary>
          <div className="mt-3 overflow-x-auto rounded-[12px] border border-border bg-surface-raised">
            <table className="w-full min-w-[44rem] text-sm">
              <caption className="sr-only">
                Every relationship in institutional memory, with its source quote
              </caption>
              <thead>
                <tr className="text-left text-xs uppercase tracking-[0.06em] text-subtle-foreground">
                  <th scope="col" className="px-4 py-2 font-semibold">From</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Relation</th>
                  <th scope="col" className="px-4 py-2 font-semibold">To</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {view.edges.map((e) => (
                  <tr key={e.id} className="border-t border-border align-top">
                    <td className="px-4 py-2 text-foreground">{e.sourceLabel}</td>
                    <td className="px-4 py-2 font-mono text-[11px] uppercase text-accent-emphasis">
                      {e.relation}
                    </td>
                    <td className="px-4 py-2 text-foreground">{e.targetLabel}</td>
                    <td className="px-4 py-2 italic text-muted-foreground">“{e.quote}”</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-subtle-foreground">
            Entity types present:{" "}
            {[...new Set(view.nodes.map((n) => nodeTypeLabel(n.type)))].join(" · ")}
          </p>
        </details>
      )}
    </div>
  );
}
