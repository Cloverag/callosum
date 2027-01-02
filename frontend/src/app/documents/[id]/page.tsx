"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Passage } from "@/components/ui/passage";
import { SourceText } from "@/components/source-text";
import { useCanEdit } from "@/components/session-gate";
import { Proof } from "@/app/memory/proof";
import { DOC_TYPE_LABEL, documentsApi, type Document, type QuarantineItem } from "@/lib/documents";
import { decisionsApi } from "@/lib/decisions";
import { factsApi, type Fact } from "@/lib/facts";
import { graphApi, sayingFirst, sentence, type GraphEdgeData, type GraphView } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { packsApi, type BoardPack } from "@/lib/packs";
import { marksIn, paragraphs } from "@/lib/source-text";
import { placed, usePlace } from "@/lib/use-place";
import { formatDate } from "@/lib/utils";
import { useSaves } from "@/lib/saved";
import { WHO_SEES } from "../who-sees";
import { Level } from "../level";
import { VersionChain } from "../version-chain";

type Loaded = { doc: Document | undefined; text: string | null; memory: GraphView | null; packs: BoardPack[] | null; waiting: Fact[] | null; waitingCount: number; leftOut: QuarantineItem[] | null; /** The record of each decision, by its title. */ decisions: Record<string, string> };

const orNull = <T,>(read: Promise<T>) => read.catch(() => null);
const MISSING = "Approved, but not found in the text";
const link = "font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** The passages under the decision each is about, and the rest last, under "". */
function byDecision(proofs: GraphEdgeData[], memory: GraphView | null): [string, GraphEdgeData[]][] {
  const isDecision = new Set(memory?.nodes.filter((n) => n.type === "Decision").map((n) => n.id));
  const groups = new Map<string, GraphEdgeData[]>();
  for (const e of proofs) {
    const title = isDecision.has(e.target) ? e.targetLabel : isDecision.has(e.source) ? e.sourceLabel : "";
    groups.set(title, [...(groups.get(title) ?? []), e]);
  }
  return [...groups].sort(([a], [b]) => Number(a === "") - Number(b === ""));
}

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  return <DocumentView key={id} id={id} />;
}

/**
 * One document: every passage of it that is on record, and where it is used. Then all its words,
 * for a reader cleared for the whole of it (ADR-020), with the passages marked where they stand.
 */
function DocumentView({ id }: { id: string }) {
  const canEdit = useCanEdit();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const saves = useSaves();
  const [raised, setRaised] = useState(0);
  useEffect(() => {
    let live = true;
    // Only the document decides whether there is a page. The rest is said to be missing where it belongs.
    Promise.all([
      documentsApi.get(id), orNull(graphApi.get()), orNull(packsApi.list({ document_id: id })),
      canEdit ? orNull(factsApi.list()) : null, orNull(documentsApi.quarantine({ document_id: id })), orNull(decisionsApi.brief()), orNull(documentsApi.text(id)),
    ]).then(
      ([doc, memory, packs, queue, leftOut, decisions, text]) => live && setData({
        doc: doc ?? undefined,
        text,
        memory,
        packs: packs?.filter((p) => p.items.some((i) => i.document_id === id)) ?? null,
        waiting: queue?.facts.filter((f) => f.document_id === id) ?? null,
        waitingCount: queue?.by_document[id] ?? 0,
        leftOut,
        decisions: Object.fromEntries((decisions ?? []).map((d) => [d.title, d.id])),
      }),
      (e) => live && setError(asApiError(e)),
    );
    return () => {
      live = false;
    };
  }, [id, canEdit, saves, raised]);
  usePlace(data !== null);

  if (error) return <div className="page"><LoadFailed what="This document" error={error} /></div>;
  if (!data) return <div className="page"><ListLoading what="the document" /></div>;
  const { doc, text, memory, packs, waiting, waitingCount, leftOut, decisions } = data;
  if (!doc) {
    return (
      <div className="page">
        <PageHeader title="Document not found" description="The link may be wrong, or the document is above your clearance." />
        <Link href="/documents" className={buttonVariants({ variant: "secondary", className: "mt-6" })}>See all documents</Link>
      </div>
    );
  }

  const proofs = sayingFirst(memory?.edges.filter((e) => e.documentId === id && e.quote) ?? []);
  const marks = text === null ? [] : marksIn(text, proofs.map((e) => ({ id: e.id, quote: e.quote })));
  /** A link to a passage lands on the words themselves, or on the list when they cannot be shown in place. */
  const inText = new Set(marks.flatMap((m) => m.ids));
  /** Not read is not the same as not there. */
  const isFound = (e: GraphEdgeData) => text === null || inText.has(e.id);
  const original = doc.source_uri && /^https?:\/\//i.test(doc.source_uri) ? doc.source_uri : null;

  return (
    <div className="page @container">
      <Link href="/documents" className={`${link} inline-block py-1 text-sm max-sm:py-3`}>All documents</Link>
      <div className="mt-2">
        <PageHeader
          below
          title={doc.title}
          description={`${DOC_TYPE_LABEL[doc.doc_type] ?? doc.doc_type}, added ${formatDate(doc.ingested_at)}. ${WHO_SEES[doc.sensitivity]}.`}
          actions={<>
            {original && <a href={original} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>Open the original</a>}
            {text !== null && proofs.length > 0 && <a href="#text" className={buttonVariants({ variant: "secondary" })}>Read the document</a>}
          </>}
        />
      </div>
      {doc.superseded_by_id && (
        <p className="mt-3 text-sm text-foreground">A newer version has replaced this one. <Link href={`/documents/${doc.superseded_by_id}`} className={link}>Open the newer version</Link></p>
      )}

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:grid-rows-[auto_1fr]">
        <Card id="passages" className={placed}>
          <h2 className="px-5 pt-5 text-lg font-semibold text-foreground sm:px-6">Passages on record</h2>
          <p className="px-5 pt-1 pb-5 text-sm text-pretty text-muted-foreground sm:px-6">
            {memory === null
              ? "They could not be loaded. Reload the page to try again."
              : proofs.length === 0
                ? memory.nodes.some((n) => n.documentId === id) ? "Approved names come from this document, but no approved statement yet." : "No approved fact comes from this document yet."
                : "A person approved what each one proves. Marked words were found here, letter for letter."}
          </p>
          {proofs.length > 0 && (
            [
              ...byDecision(proofs.filter(isFound), memory),
              // Apart from the proved ones, or the promise above them would cover words that are not there.
              ...(proofs.every(isFound) ? [] : [[MISSING, proofs.filter((e) => !isFound(e))] as [string, GraphEdgeData[]]]),
            ].map(([title, edges]) => (
              <section key={title} className="border-t border-border">
                <h3 className="px-5 pt-5 text-base font-semibold break-words text-foreground sm:px-6">
                  {decisions[title] ? <Link href={`/decisions/${decisions[title]}`} className="underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{title}</Link> : title || "Also on record"}
                </h3>
                {title === MISSING && <p className="px-5 pt-1 text-sm text-muted-foreground sm:px-6">A person approved {edges.length === 1 ? "this" : "these"}, and the words are not in the document as quoted.</p>}
                <ul className="divide-y divide-border">
                  {edges.map((e) => (
                    <li key={e.id} id={inText.has(e.id) ? undefined : e.id} className={`${placed} px-5 py-5 sm:px-6`}>
                      <Proof edge={e} here found={isFound(e)} />
                      {inText.has(e.id) && <a href={`#${encodeURIComponent(e.id)}`} aria-label={`See it in the text: ${e.quote}`} className={`${link} mt-1 inline-block py-1 text-xs max-sm:py-3.5`}>See it in the text</a>}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </Card>

        <Card className="@4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1 divide-y divide-border text-sm [&>section]:px-5 [&>section]:py-5">
          {waiting && waitingCount > 0 && (
            <section>
              <h2 className="font-semibold text-foreground">Waiting for approval</h2>
              <p className="mt-1 text-muted-foreground">{waiting.length === 0 ? `${waitingCount} ${waitingCount === 1 ? "fact" : "facts"}` : waiting.map((f) => (f.target ? sentence(f.source, f.type, f.target) : f.source)).slice(0, 3).join(". ")}{waiting.length > 0 && waitingCount > Math.min(3, waiting.length) && `, and ${waitingCount - Math.min(3, waiting.length)} more`}.</p>
              <Link href="/facts" className={`${link} mt-1 inline-block py-0.5`}>Review {waitingCount === 1 ? "it" : "them"}</Link>
            </section>
          )}
          <section>
            <h2 className="font-semibold text-foreground">Board packs that hold it</h2>
            {packs === null ? (
              <p className="mt-1 text-muted-foreground">They could not be loaded.</p>
            ) : packs.length === 0 ? (
              <p className="mt-1 text-muted-foreground">None.</p>
            ) : (
              <ul className="mt-1">{packs.map((p) => <li key={p.id}><Link href={`/packs#${p.id}`} className={`${link} inline-block py-0.5`}>{p.title}, version {p.version_no}</Link></li>)}</ul>
            )}
          </section>
          {leftOut && leftOut.length > 0 && (
            <section>
              <h2 className="font-semibold text-foreground">Left out of the record</h2>
              <p className="mt-1 text-muted-foreground">The AI said this came from the document, and the words were not found in it.</p>
              <ul className="mt-3 space-y-4">
                {leftOut.slice(0, 3).map((q) => (
                  <li key={q.id}>{q.quote ? <Passage verified={false} quote={q.quote} /> : <Badge tone="warning">No quote was given</Badge>}</li>
                ))}
              </ul>
              {leftOut.length > 3 && <p className="mt-3 text-muted-foreground">And {leftOut.length - 3} more, under Documents, Left out.</p>}
            </section>
          )}
          <Level doc={doc} onRaised={() => setRaised((n) => n + 1)} />
          <section>
            <h2 className="mb-2 font-semibold text-foreground">Versions</h2>
            {/* Read again once it was closed further: newer versions close with it. */}
            <VersionChain key={doc.sensitivity} document={doc} />
          </section>
        </Card>

        <Card id="text" className={`${placed} px-5 pb-5 sm:px-6 @4xl:col-start-1`}>
          {/* Stays in view, or a reader who lands on a quote does not see whose words they are. */}
          <div className="sticky top-0 z-10 -mx-5 flex items-baseline justify-between gap-4 rounded-t-(--radius-card) border-b border-border bg-surface-raised px-5 py-3 sm:-mx-6 sm:px-6">
            <h2 className="min-w-0 truncate font-semibold text-foreground">{doc.title}, in full</h2>
            {proofs.length > 0 && <a href="#passages" className={`${link} shrink-0 py-1 text-sm`}><span className="max-sm:hidden">Back to passages</span><span className="sm:hidden">Passages</span></a>}
          </div>
          <p className="pt-4 pb-5 text-sm text-pretty text-muted-foreground">
            {text === null ? "Its text could not be loaded. Reload the page to try again." : marks.length > 0 ? "Its own words. The marked ones are on record." : "Its own words."}
          </p>
          {text !== null && <SourceText className="max-w-prose" blocks={paragraphs(text)} marks={marks} />}
        </Card>
      </div>
    </div>
  );
}
