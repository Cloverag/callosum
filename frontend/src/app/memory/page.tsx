"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { DocumentLink } from "@/components/ui/document-link";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { Input } from "@/components/ui/input";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/vendor/skeleton";
import { documentsApi } from "@/lib/documents";
import { factsApi } from "@/lib/facts";
import { isLike, wordsOf } from "@/lib/find-name";
import { graphApi, joinAliases, relation, sayingFirst, sentence, type GraphEdgeData, type GraphView } from "@/lib/graph";
import { entityTypeDistribution, relationTypeDistribution } from "@/lib/graph-stats";
import type { ApiError } from "@/lib/http";
import { insightsOf } from "@/lib/insights";
import { provenanceOf } from "@/lib/provenance";
import { useSaves } from "@/lib/saved";
import { EvidencePanel } from "./evidence-panel";
import { FindName } from "./find-name";
import { GraphQualityPanel } from "./graph-quality";
import type { GraphFocus, LayoutMode } from "./knowledge-graph";
import { MemoryGrowth } from "./memory-growth";
import { MemoryHealth } from "./memory-health";
import { Proof } from "./proof";

/** The graph library is most of this page's weight. Loaded here, no other page prefetches it. */
const loadGraph = () => import("./knowledge-graph").then((m) => m.KnowledgeGraph);
type Graph = Awaited<ReturnType<typeof loadGraph>>;

const names = (n: number) => `${n} name${n === 1 ? "" : "s"}`;
const connections = (n: number) => `${n} connection${n === 1 ? "" : "s"}`;
type View = "list" | LayoutMode;
const VIEWS = [["list", "List"], ["force", "Map"], ["hierarchy", "By decision"]] as const;

/** A map needs room. A phone would cut every name on it, so there the page is the words themselves. */
const ROOM = "(min-width: 768px)";
const watchRoom = (changed: () => void) => {
  const query = window.matchMedia?.(ROOM);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
};

/** The decision with the most behind it: opened on that, the map shows at once what it is for. */
const richest = (view: GraphView) =>
  view.nodes.filter((n) => n.type === "Decision").reduce<GraphView["nodes"][number] | null>((a, b) => (a && a.degree >= b.degree ? a : b), null)?.id ?? null;

const summary =
  "cursor-pointer text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** "document:…" from the list of filters, or from the address. */
const focusOf = (value: string) => {
  const colon = value.indexOf(":");
  return colon > 0 ? ({ kind: value.slice(0, colon), value: value.slice(colon + 1) } as GraphFocus) : null;
};

/**
 * Institutional Memory: every approved fact, and the words that prove it. The server filters it
 * to what the reader may see and says how much it held back.
 */
export default function MemoryPage() {
  const canEdit = useCanEdit();
  const [view, setView] = useState<GraphView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // Only one of these narrows the graph at a time.
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<GraphFocus | null>(null);
  /** Goes up with each name that is searched for, so that the map goes to it again if it was moved away. */
  const [searched, setSearched] = useState(0);
  const [checking, setChecking] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const roomy = useSyncExternalStore(watchRoom, () => window.matchMedia?.(ROOM).matches ?? false, () => false);
  const [chosen, setChosen] = useState<View | null>(null);
  const shown = roomy ? (chosen ?? "force") : "list";

  // Fetched beside the facts it draws, not after them. By hand: React keeps the placeholder of a
  // `dynamic` part up for 300 ms, however soon the part is there.
  const [KnowledgeGraph, setGraph] = useState<Graph | null>(null);
  useEffect(() => {
    if (!roomy) return;
    // Thrown while drawing, so the error page answers, which reloads after a release.
    loadGraph().then((g) => setGraph(() => g), (e) => setGraph(() => { throw e; }));
  }, [roomy]);

  const saves = useSaves(); // a fact approved in the panel is in the memory now
  useEffect(() => {
    let live = true;
    graphApi.get().then(
      (all) => {
        if (!live) return;
        const v = joinAliases(all);
        setView(v);
        // As it was left, when the reader comes back to it.
        const left = new URLSearchParams(window.location.search);
        const [name, as, only] = [left.get("name"), left.get("as"), left.get("only")];
        if (VIEWS.some(([id]) => id === as)) setChosen(as as View);
        if (only) setFocus(focusOf(only));
        else setSelected(name === "all" ? null : v.nodes.some((n) => n.id === name) ? name : richest(v));
      },
      (e) => live && setError(asApiError(e))
    );
    return () => {
      live = false;
    };
  }, [saves]);

  /** What is shown is kept in the address, so that Back brings it back. */
  function keep(change: Record<string, string | null>) {
    const address = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(change)) if (value) address.set(key, value); else address.delete(key);
    window.history.replaceState(null, "", `${window.location.pathname}${address.size ? `?${address}` : ""}`);
  }

  function show(as: View) {
    setChosen(as);
    keep({ as });
  }

  function select(id: string | null) {
    setSelected(id);
    if (id) setFocus(null);
    keep({ name: id ?? "all", ...(id && { only: null }) });
  }

  function narrow(value: string) {
    setFocus(focusOf(value));
    setSelected(null);
    keep({ only: value || null, name: "all" });
  }

  const withheld = view !== null && view.withheldNodes + view.withheldEdges > 0;
  const withheldBadge = withheld && (
    <Badge tone="warning">{names(view.withheldNodes)} and {connections(view.withheldEdges)} withheld</Badge>
  );
  const header = (
    <PageHeader
      title="Memory"
      description="What the board has on record, and how it connects. Every connection keeps the words that prove it."
    />
  );

  if (error || view?.nodes.length === 0) {
    return (
      <div className="page">
        {header}
        <div className="mt-6">
          {error ? (
            <LoadFailed what="Memory" error={error} />
          ) : withheld ? (
            <EmptyList title="Nothing here is readable at your clearance.">{withheldBadge}</EmptyList>
          ) : (
            <EmptyList title="No approved facts yet.">
              {canEdit ? <><Link href="/documents" className="text-accent-emphasis underline underline-offset-2">Add a document</Link>. What is found in it appears</>
                : "What is found in your company’s documents appears"} here once someone approves it.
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              {roomy && <Segmented label="Show as" options={VIEWS} value={shown} onChange={show} />}
              <span>{names(view.nodes.length)}, {connections(view.edges.length)}</span>
              {withheldBadge}
            </div>
            {shown !== "list" && (
              <FindName view={view} onFind={(id) => { select(id); setSearched((n) => n + 1); }} />
            )}
            <label className="flex min-w-0 max-w-full items-center gap-2">
              Show
              <select
                value={focus ? `${focus.kind}:${focus.value}` : ""}
                onChange={(e) => narrow(e.target.value)}
                className="h-10 min-w-0 max-w-72 rounded-(--radius-control) border border-field bg-surface-raised px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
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
          <span role="status">Loading the memory…</span>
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

      {view && shown === "list" ? (
        <WordList edges={listed(view, focus)} />
      ) : (
        <Card
          // Every name of the tree at a size that can be read is taller than a window, so the page scrolls instead.
          style={{ "--tall": shown === "hierarchy" && !selected && view ? `${view.nodes.length * 2.8}rem` : "0rem" } as React.CSSProperties}
          className="mt-4 overflow-hidden @4xl:grid @4xl:h-[max(34rem,calc(100dvh-18rem),var(--tall))] @4xl:grid-cols-[minmax(0,1fr)_21rem] @4xl:grid-rows-[minmax(0,1fr)]">
          <div className="h-[28rem] @4xl:h-full">
            {view && KnowledgeGraph ? (
              <KnowledgeGraph view={view} selected={selected} onSelect={select} focus={focus} home={richest(view)} searched={searched} mode={shown === "hierarchy" ? "hierarchy" : "force"} />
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
      )}

      {view && (
        <>
          <Card className="mt-8">
            <h2 className="px-5 pt-5 text-sm font-semibold text-foreground sm:px-6">Where it came from</h2>
            <ul className="mt-1 divide-y divide-border">
              {provenanceOf(view).map((p) => (
                <li key={p.documentId}>
                  <Entry className="py-4" margin={<span>{p.entities} new name{p.entities === 1 ? "" : "s"}, {connections(p.relationships)}</span>}>
                    <p className="font-semibold break-words text-foreground">{p.label}</p>
                    {!roomy && p.decisions.map((d) => <p key={d.id} className="mt-1 text-sm break-words text-muted-foreground">{d.label}</p>)}
                    {roomy && p.decisions.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          select(d.id);
                          if (shown === "list") show("force");
                          // The words are further up the page, and may have only just been put there.
                          setTimeout(() => panel.current?.focus());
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

/** Every connection with its words, one document at a time, and a way to find a word in them. */
function WordList({ edges }: { edges: GraphEdgeData[] }) {
  const [query, setQuery] = useState("");
  const asked = query.trim().toLowerCase();
  const said = useMemo(() => edges.map((e) => `${sentence(e.sourceLabel, e.relation, e.targetLabel)} ${e.quote}`), [edges]);
  const words = useMemo(() => said.map((s) => [...new Set(wordsOf(s))]), [said]);
  const exact = useMemo(() => edges.filter((_, i) => said[i].toLowerCase().includes(asked)), [edges, said, asked]);
  // A misspelt word is guessed at only when nothing holds the letters as typed.
  const near = useMemo(
    () => (exact.length || !wordsOf(asked).length ? [] : edges.filter((_, i) => isLike(words[i], asked))),
    [exact, edges, words, asked]
  );
  const found = near.length ? near : exact;
  const groups = new Map<string, GraphEdgeData[]>();
  for (const e of found) groups.set(e.documentId, [...(groups.get(e.documentId) ?? []), e]);
  return (
    <div className="mt-4 space-y-4">
      <Input icon={<Search />} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a name or a word" aria-label="Find a name or a word in the memory" className="max-w-md" />
      {near.length > 0 && <p role="status" className="text-sm text-muted-foreground">Nothing says “{query.trim()}”. {near.length === 1 ? "This fact is" : `These ${near.length} facts are`} the closest to it.</p>}
      {found.length === 0 && <p role="status" className="text-sm text-muted-foreground">{asked ? <>No approved fact says “{query.trim()}”. Only facts are searched here, so a <Link href="/documents" className="text-accent-emphasis">document</Link> may still say it.</> : "Nothing on record fits this filter."}</p>}
      {[...groups].map(([id, own], i) => (
        // A new key while searching, so every group that holds the word is open.
        <Card key={`${id}${asked && "-found"}`}>
          <details open={i === 0 || asked !== ""} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus sm:px-6">
              <h2 className="mr-auto min-w-0 text-base font-semibold break-words text-foreground">{own[0].document}</h2>
              <span className="shrink-0 text-sm text-muted-foreground">{connections(own.length)}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-hover) group-open:rotate-180" aria-hidden />
            </summary>
            <ul aria-label={`From ${own[0].document}`} className="grid divide-y divide-border border-t border-border @4xl:grid-cols-2 @4xl:divide-y-0">
              {own.map((e) => <li key={e.id} className="border-border p-5 sm:px-6 @4xl:border-b @4xl:odd:border-r"><Proof edge={e} here /></li>)}
            </ul>
            <p className="px-5 py-3 text-sm sm:px-6"><DocumentLink id={id}>Open {own[0].document}</DocumentLink></p>
          </details>
        </Card>
      ))}
    </div>
  );
}

/** The list keeps to the same filter as the map. */
function listed(view: GraphView, focus: GraphFocus | null) {
  const edges = sayingFirst(view.edges);
  if (!focus) return edges;
  const ofKind = new Set(view.nodes.filter((n) => n.type === focus.value).map((n) => n.id));
  return edges.filter((e) =>
    focus.kind === "document" ? e.documentId === focus.value : focus.kind === "relation" ? e.relation === focus.value : ofKind.has(e.source) || ofKind.has(e.target),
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
    documentsApi.leftOut({ limit: 1 }).then((q) => setLeftOut(q.total)).catch(() => {});
  }, [canEdit]);

  return (
    <Card className="mt-3 divide-y divide-border">
      <MemoryHealth memory={memory} waiting={canEdit ? waiting : undefined} leftOut={leftOut} />
      <MemoryGrowth growth={memoryGrowth} />
      <GraphQualityPanel quality={quality} />
    </Card>
  );
}
