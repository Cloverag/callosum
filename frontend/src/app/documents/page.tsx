"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RecordLink } from "@/components/ui/record-link";
import { Tabs } from "@base-ui/react/tabs";
import { Passage } from "@/components/ui/passage";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { useCanEdit } from "@/components/session-gate";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useSaved } from "@/lib/saved";
import type { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";
import { factsApi } from "@/lib/facts";
import { usePaged } from "@/lib/paged";
import { ShowMore } from "@/components/ui/show-more";
import { useMemory } from "@/lib/use-memory";
import { cn, formatDate } from "@/lib/utils";
import { documentsApi, DOC_TYPE_LABEL, type Document } from "@/lib/documents";
import { IntakeDialog } from "./intake-dialog";
import { QuarantineList } from "./quarantine-list";
import { VersionChain } from "./version-chain";
import { WHO_SEES } from "./who-sees";

/** How far the AI has got with a document. Until it is done, facts may be missing. */
const READING: Record<Document["extraction"], [BadgeTone, string]> = {
  pending: ["accent", "Being read by AI"],
  done: ["success", "Read by AI"],
  failed: ["warning", "Not fully read by AI"],
};

const panel =
  "mt-5 rounded-(--radius-card) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus " +
  "focus-visible:ring-offset-4 focus-visible:ring-offset-surface";

const TABS = { documents: "Documents", quarantine: "Left out" } as const;

const readDocuments = (_: string, limit: number, after?: string) => documentsApi.page({ limit, after });
const readLeftOut = (_: string, limit: number, after?: string) => documentsApi.leftOut({ limit, after });

export default function DocumentsPage() {
  const canEdit = useCanEdit();
  const list = usePaged(readDocuments);
  const { load: loadDocuments, change, error } = list;
  const documents = list.page?.items ?? null;
  // Its failure is its own: the documents still show, and "nothing was left out" is not claimed.
  const leftOut = usePaged(readLeftOut);
  const { load: loadLeftOut } = leftOut;
  const [retryError, setRetryError] = useState<ApiError | null>(null);
  const [intakeOpen, setIntakeOpen] = useState(false);
  // The document being revised, or null for an ordinary intake. One dialog serves both.
  const [revising, setRevising] = useState<Document | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(() => {
    void loadDocuments();
    void loadLeftOut();
  }, [loadDocuments, loadLeftOut]);

  useEffect(load, [load]);
  useSaved(load);
  // While the AI is still reading one. A turn that fails is tried again.
  const isReading = !!documents?.some((d) => d.extraction === "pending");
  useEffect(() => {
    if (!isReading) return;
    const again = setInterval(load, 5000);
    return () => clearInterval(again);
  }, [isReading, load]);

  const onIngested = useCallback((doc: Document, supersededId: string | null) => {
    change((p) => {
      const next = [doc, ...p.items];
      // What the server just did to the older version, so its badge is right without asking again.
      return { ...p, total: p.total + 1, items: supersededId ? next.map((d) => (d.id === supersededId ? { ...d, superseded_by_id: doc.id } : d)) : next };
    });
    void loadLeftOut();
  }, [change, loadLeftOut]);

  const closeDialog = useCallback(() => {
    setIntakeOpen(false);
    setRevising(null);
  }, []);

  const startRevision = useCallback((doc: Document) => {
    setRevising(doc);
    setIntakeOpen(true);
  }, []);

  async function retry(doc: Document) {
    setRetryError(null);
    try {
      await documentsApi.retry(doc.id);
      change((p) => ({ ...p, items: p.items.map((d) => (d.id === doc.id ? { ...d, extraction: "pending" } : d)) }));
    } catch (e) {
      setRetryError(asApiError(e));
    }
  }

  const counts = { documents: list.page?.total, quarantine: leftOut.page?.total };

  return (
    <div className="page">
      <PageHeader
        title="Documents"
        description="What the record is built from, and what the AI claimed but could not prove."
        actions={canEdit && <Button onClick={() => setIntakeOpen(true)}>Add a document</Button>}
      />

      <Tabs.Root defaultValue="documents" className="mt-6">
        <Tabs.List aria-label="Documents, and what was left out of the record" className="flex w-fit rounded-(--radius-control) bg-surface-sunken p-1">
          {(["documents", "quarantine"] as const).map((key) => (
            <Tabs.Tab
              key={key}
              value={key}
              className={({ active }) =>
                "rounded-(--radius-control) px-3 py-1 text-sm max-sm:min-h-11 font-medium transition-colors duration-(--duration-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus " +
                (active ? "bg-surface-raised text-foreground" : "text-muted-foreground hover:text-foreground")
              }
            >
              {TABS[key]}
              {counts[key] !== undefined && <span className="ml-2 font-normal text-muted-foreground tabular-nums">{counts[key]}</span>}
            </Tabs.Tab>
          ))}
        </Tabs.List>

        <Tabs.Panel value="documents" className={panel}>
          {retryError && (
            <p role="alert" className="mb-3 text-sm text-danger-emphasis">
              The document was not read again. {serverMessage(retryError)}
            </p>
          )}
          {error ? (
            <LoadFailed what="Documents" error={error} />
          ) : (
            <DocumentList
              documents={documents}
              onAdd={() => setIntakeOpen(true)}
              onRevise={startRevision}
              onRetry={retry}
              expanded={expanded}
              onToggle={(id) => setExpanded((prev) => (prev === id ? null : id))}
            />
          )}
          {!error && list.page && (
            <ShowMore shown={list.page.items.length} total={list.page.total} busy={list.busy} error={list.moreError} onMore={list.more} />
          )}
        </Tabs.Panel>
        <Tabs.Panel value="quarantine" className={panel}>
          {leftOut.error ? (
            <LoadFailed what="What was left out" error={leftOut.error} />
          ) : (
            <QuarantineList items={leftOut.page?.items ?? null} />
          )}
          {!leftOut.error && leftOut.page && (
            <ShowMore shown={leftOut.page.items.length} total={leftOut.page.total} busy={leftOut.busy} error={leftOut.moreError} onMore={leftOut.more} />
          )}
        </Tabs.Panel>
      </Tabs.Root>

      <IntakeDialog
        open={intakeOpen}
        onClose={closeDialog}
        onIngested={onIngested}
        supersedes={revising}
      />
    </div>
  );
}

function DocumentList({ documents, onAdd, onRevise, onRetry, expanded, onToggle }: {
  documents: Document[] | null;
  onAdd: () => void;
  onRevise: (doc: Document) => void;
  onRetry: (doc: Document) => void;
  expanded: string | null;
  onToggle: (id: string) => void;
}) {
  const canEdit = useCanEdit();
  const memory = useMemory();
  /** Facts waiting, by document. Without them the list says nothing about them. */
  const [waiting, setWaiting] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!canEdit) return;
    let live = true;
    factsApi.list().then((queue) => live && setWaiting(queue.by_document), () => {});
    return () => {
      live = false;
    };
  }, [canEdit, documents]);
  if (documents === null) return <ListLoading what="documents" />;
  if (documents.length === 0) {
    return (
      <>
        {/* Somebody who may not read them is told so, and not that there are none. */}
        {canEdit
          ? <EmptyList title="No documents yet">Add a transcript, a memo or an email. The AI lists what it finds, and you approve what goes on record.</EmptyList>
          : <EmptyList title="No documents that you can read">A founder, an admin or an executive adds them, and chooses who may read each one.</EmptyList>}
        {canEdit && <Button variant="secondary" className="mt-4" onClick={onAdd}>Add a document</Button>}
      </>
    );
  }

  return (
    <Card>
      <ul className="divide-y divide-border">
        {documents.map((doc, i) => {
          const isOpen = expanded === doc.id;
          const [tone, reading] = READING[doc.extraction];
          const proofs = memory?.edges.filter((e) => e.documentId === doc.id && e.quote && e.relation !== "ALIAS_OF") ?? [];
          // The longest that fits a line or two; two words that name a meeting say nothing about the document.
          const short = proofs.filter((e) => e.quote.length <= 80);
          const best = (short.length ? short : proofs).reduce<(typeof proofs)[number] | null>((a, b) => (a && a.quote.length >= b.quote.length ? a : b), null);
          return (
            <li key={doc.id}>
              <Entry
                margin={
                  <>
                    <span>{formatDate(doc.ingested_at)}</span>
                    {doc.revision > 1 && <span>Version {doc.revision}</span>}
                    {doc.superseded_by_id !== null && <Badge>Superseded</Badge>}
                  </>
                }
                actions={
                  <>
                  {canEdit && doc.extraction === "failed" && (
                    <Button size="sm" variant="secondary" onClick={() => onRetry(doc)}>Read again</Button>
                  )}
                  <RecordLink href={`/documents/${doc.id}`} aria-label={`Open: ${doc.title}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>Open</RecordLink>
                  <Button size="sm" variant="ghost" onClick={() => onToggle(doc.id)} aria-label={`History: ${doc.title}`} aria-expanded={isOpen} aria-controls={isOpen ? `chain-${doc.id}` : undefined}>
                    History
                  </Button>
                  {/* On superseded ones too: the server says what to revise instead, which a missing button would not. */}
                  {canEdit && (doc.doc_type === "meeting_notes"
                    ? <Link href="/notes" aria-label={`Correct in Notes: ${doc.title}`} className={buttonVariants({ size: "sm", variant: "ghost" })}>Correct in Notes</Link>
                    : <Button size="sm" variant="ghost" onClick={() => onRevise(doc)} aria-label={`New version: ${doc.title}`}>New version</Button>)}
                  </>
                }
                aside={memory && best && doc.sensitivity < 3 && (
                  <div className="text-sm">
                    <Passage verified quote={best.quote} />
                  </div>
                )}
              >
                {/* A superseded one is quieter, not struck out: it is still the record. */}
                <h2 className={cn("text-lg leading-snug font-semibold break-words", doc.superseded_by_id === null ? "text-foreground" : "text-muted-foreground")}>
                  <RecordLink prefetch={i === 0 || undefined} href={`/documents/${doc.id}`} className="max-sm:inline-block max-sm:py-1 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{doc.title}</RecordLink>
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{DOC_TYPE_LABEL[doc.doc_type] ?? doc.doc_type}. {WHO_SEES[doc.sensitivity]}.</p>
                {/* Read is what every document should be. Only what is not needs a word. */}
                <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm empty:hidden">
                  {memory && (proofs.length === 0
                    ? <span className="text-muted-foreground">{memory.nodes.some((n) => n.documentId === doc.id) ? "Names on record, but no statement yet" : "Nothing on record yet"}</span>
                    : <DocumentLink id={doc.id}>{proofs.length} {proofs.length === 1 ? "passage" : "passages"} on record</DocumentLink>)}
                  {/* A list is read over a shoulder. What few may read is a click away. */}
                  {best && doc.sensitivity >= 3 && <span className="text-muted-foreground">Not shown in the list, because few may read it</span>}
                  {doc.extraction !== "done" && <Badge tone={tone}>{reading}</Badge>}
                  {!!waiting?.[doc.id] && <Link href="/facts" className="max-sm:inline-block max-sm:-my-2 max-sm:py-3 text-accent-emphasis focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{waiting[doc.id]} {waiting[doc.id] === 1 ? "fact" : "facts"} to approve</Link>}
                </p>

                {isOpen && (
                  <div id={`chain-${doc.id}`} className="mt-3 border-t border-border pt-4">
                    <VersionChain document={doc} />
                  </div>
                )}
              </Entry>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
