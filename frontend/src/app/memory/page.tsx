"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/vendor/skeleton";
import { documentsApi } from "@/lib/documents";
import { factsApi } from "@/lib/facts";
import { graphApi, type GraphView } from "@/lib/graph";
import { entityTypeDistribution, relationTypeDistribution } from "@/lib/graph-stats";
import type { ApiError } from "@/lib/http";
import { insightsOf } from "@/lib/insights";
import { provenanceOf } from "@/lib/provenance";
import { EvidencePanel } from "./evidence-panel";
import { GraphQualityPanel } from "./graph-quality";
import type { GraphFocus } from "./knowledge-graph";
import { MemoryGrowth } from "./memory-growth";
import { MemoryHealth } from "./memory-health";
import { Proof, relation } from "./proof";

/** The graph library is most of this page's weight. Loaded here, no other page prefetches it. */
const KnowledgeGraph = dynamic(() => import("./knowledge-graph").then((m) => m.KnowledgeGraph), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

const names = (n: number) => `${n} name${n === 1 ? "" : "s"}`;
const connections = (n: number) => `${n} connection${n === 1 ? "" : "s"}`;
const summary =
  "cursor-pointer text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/**
 * Institutional Memory: every approved fact, and the words that prove it. The server filters it
 * to what the reader may see and says how much it held back.
 */
export default function MemoryPage() {
  const [view, setView] = useState<GraphView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // Only one of these narrows the graph at a time.
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<GraphFocus | null>(null);
  const [checking, setChecking] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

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

  function select(id: string | null) {
    setSelected(id);
    if (id) setFocus(null);
  }

  function narrow(value: string) {
    const colon = value.indexOf(":");
    setFocus(value ? ({ kind: value.slice(0, colon), value: value.slice(colon + 1) } as GraphFocus) : null);
    setSelected(null);
  }

  const withheld = view !== null && view.withheldNodes + view.withheldEdges > 0;
  const withheldBadge = withheld && (
    <Badge tone="warning">{names(view.withheldNodes)} and {connections(view.withheldEdges)} withheld</Badge>
  );
  const header = (
    <PageHeader
      title="Institutional Memory"
      description="What the board has on record, and how it connects. Every connection keeps the words that prove it."
    />
  );

  if (error || view?.nodes.length === 0) {
    return (
      <div className="page">
        {header}
        <div className="mt-6">
          {error ? (
            <LoadFailed what="Institutional memory" error={error} />
          ) : withheld ? (
            <EmptyList title="Nothing here is readable at your clearance.">{withheldBadge}</EmptyList>
          ) : (
            <EmptyList title="No approved facts yet.">
              <Link href="/documents" className="text-accent-emphasis underline underline-offset-2">Add a document</Link>. What is
              found in it appears here once someone approves it.
            </EmptyList>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page @container">
      {header}

      <div className="mt-6 flex min-h-10 flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm text-muted-foreground">
        {view ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>{names(view.nodes.length)}</span>
              <span>{connections(view.edges.length)}</span>
              {withheldBadge}
            </div>
            <label className="flex min-w-0 max-w-full items-center gap-2">
              Show
              <select
                value={focus ? `${focus.kind}:${focus.value}` : ""}
                onChange={(e) => narrow(e.target.value)}
                className="h-10 min-w-0 max-w-72 rounded-(--radius-control) border border-border-strong bg-surface-raised px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <option value="">Everything</option>
                <optgroup label="From one document">
                  {view.documents.map((d) => <option key={d.id} value={`document:${d.id}`}>{d.title}</option>)}
                </optgroup>
                <optgroup label="One kind of name">
                  {entityTypeDistribution(view).map((t) => <option key={t.key} value={`entityType:${t.key}`}>{t.label} ({t.count})</option>)}
                </optgroup>
                <optgroup label="One kind of connection">
                  {relationTypeDistribution(view).map((t) => <option key={t.key} value={`relation:${t.key}`}>{relation(t.key)} ({t.count})</option>)}
                </optgroup>
              </select>
            </label>
          </>
        ) : (
          <span>Reading the graph…</span>
        )}
      </div>

      {withheld && (
        <p className="mt-2 max-w-prose text-xs text-muted-foreground">
          Withheld means the source is above your clearance, or is not on record. Only the count is shown.
        </p>
      )}
      {view?.truncated && (
        <p role="status" className="mt-2 max-w-prose text-xs text-muted-foreground">
          There is too much to draw at once. Showing {view.nodes.length} of {names(view.totalNodes)}, the best
          connected first, and {view.edges.length} of {connections(view.totalEdges)}.
        </p>
      )}

      <Card className="mt-4 overflow-hidden @4xl:grid @4xl:h-[max(34rem,calc(100dvh-18rem))] @4xl:grid-cols-[minmax(0,1fr)_21rem] @4xl:grid-rows-[minmax(0,1fr)]">
        <div className="h-[28rem] @4xl:h-full">
          {view ? (
            <KnowledgeGraph view={view} selected={selected} onSelect={select} focus={focus} />
          ) : (
            <Skeleton className="h-full w-full rounded-none" />
          )}
        </div>
        <div
          ref={panel}
          role="region"
          aria-label="The words behind it"
          tabIndex={0}
          className="min-h-56 border-t border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus @4xl:overflow-y-auto @4xl:border-t-0 @4xl:border-l"
        >
          {view && <EvidencePanel view={view} selected={selected} />}
        </div>
      </Card>

      {view && (
        <>
          {/* A canvas needs sight and a pointer. The same facts, as text. */}
          <details className="mt-4">
            <summary className={summary}>View the graph as a list</summary>
            <Card className="mt-3">
              <ul aria-label="Every connection, with its words" className="divide-y divide-border">
                {view.edges.map((e) => <li key={e.id} className="p-5 sm:px-6"><Proof edge={e} /></li>)}
              </ul>
            </Card>
          </details>

          <Card className="mt-8">
            <h2 className="px-5 pt-5 text-sm font-semibold text-foreground sm:px-6">Where it came from</h2>
            <ul className="mt-1 divide-y divide-border">
              {provenanceOf(view).map((p) => (
                <li key={p.documentId}>
                  <Entry className="py-4" margin={<span>{p.entities} new name{p.entities === 1 ? "" : "s"}, {connections(p.relationships)}</span>}>
                    <p className="font-semibold break-words text-foreground">{p.label}</p>
                    {p.decisions.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          select(d.id);
                          panel.current?.focus(); // the words are further up the page
                        }}
                        className="mt-1 block py-0.5 text-left text-sm break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        {d.label}
                      </button>
                    ))}
                  </Entry>
                </li>
              ))}
            </ul>
          </Card>

          <details className="mt-8" onToggle={(e) => setChecking(e.currentTarget.open)}>
            <summary className={summary}>How well the memory is checked</summary>
            {checking && <Checks view={view} />}
          </details>
        </>
      )}
    </div>
  );
}

/** Asks for its two counts only once somebody opens it. */
function Checks({ view }: { view: GraphView }) {
  const canEdit = useCanEdit();
  const [waiting, setWaiting] = useState<number | null>(null);
  const [leftOut, setLeftOut] = useState<number | null>(null);
  const { memory, quality, memoryGrowth } = insightsOf(view);

  useEffect(() => {
    // Left as null when it fails: the row then says it was not counted.
    if (canEdit) factsApi.list().then((q) => setWaiting(q.total)).catch(() => {});
    documentsApi.quarantine().then((q) => setLeftOut(q.length)).catch(() => {});
  }, [canEdit]);

  return (
    <Card className="mt-3 divide-y divide-border">
      <MemoryHealth memory={memory} waiting={canEdit ? waiting : undefined} leftOut={leftOut} />
      <MemoryGrowth growth={memoryGrowth} />
      <GraphQualityPanel quality={quality} />
    </Card>
  );
}
