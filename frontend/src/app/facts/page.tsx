"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Said } from "@/components/ui/said";
import { Passage } from "@/components/ui/passage";
import { serverMessage } from "@/lib/error-text";
import { factsApi, type Fact, type FactQueue } from "@/lib/facts";
import { nodeTypeLabel, sentence } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { useSaved } from "@/lib/saved";
import { formatDate } from "@/lib/utils";

/**
 * What the AI read in the documents, one fact at a time. Nothing here is in the memory yet,
 * and there is no "approve all": each one is a judgement somebody signs.
 */
export default function FactsPage() {
  const [queue, setQueue] = useState<FactQueue | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => factsApi.list().then(setQueue).catch((e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load]);
  useSaved(load);

  async function decide(fact: Fact, action: "approve" | "reject") {
    setBusy(fact.id);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action);
      const left = (queue?.facts ?? []).filter((f) => f.id !== fact.id);
      // The server sends a page at a time, so an empty page may have another behind it.
      if (left.length === 0) await load();
      else setQueue((q) => q && { ...q, facts: left, total: q.total - 1 });
      setAnnouncement(`${action === "approve" ? "Approved" : "Rejected"}: ${fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source}.`);
      // The button that had focus has gone with its fact.
      listRef.current?.focus();
    } catch (e) {
      setFailed({ id: fact.id, text: serverMessage(asApiError(e)) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Facts to approve"
        description="What the AI found in your documents. Nothing enters the memory until you approve it. For a name, check that it is real and spelled right. For a statement, check it against the marked words."
      />
      <Said>{announcement}</Said>

      <div ref={listRef} tabIndex={-1} role="region" aria-label="Facts to approve" className="mt-6 focus-visible:outline-none">
        {error ? (
          <LoadFailed what="Facts" error={error} />
        ) : queue === null ? (
          <ListLoading what="facts" />
        ) : (
          <>
            {(queue.total > 0 || queue.withheld > 0) && (
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {queue.total > 0 && (
                  <span>{queue.total} waiting{queue.total > queue.facts.length && `, showing the first ${queue.facts.length}`}</span>
                )}
                {queue.withheld > 0 && <Badge tone="warning">{queue.withheld} above your clearance</Badge>}
                {queue.facts.some((f) => f.quote) && <span className="text-xs">Marked words were found, letter for letter, in the document.</span>}
              </div>
            )}
            {queue.facts.length === 0 ? (
              <EmptyList title={queue.withheld > 0 ? "Nothing you can read is waiting." : "No facts are waiting yet."}>
                {queue.withheld === 0 && "They appear here after a document is added."}
              </EmptyList>
            ) : (
              <Card>
                <ul className="divide-y divide-border">
                  {queue.facts.map((f) => (
                    <li key={f.id}>
                      <FactEntry
                        fact={f}
                        busy={busy === f.id}
                        disabled={busy !== null}
                        failed={failed?.id === f.id ? failed.text : null}
                        onDecide={(action) => decide(f, action)}
                      />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function FactEntry({ fact, busy, disabled, failed, onDecide }: {
  fact: Fact;
  busy: boolean;
  disabled: boolean;
  failed: string | null;
  onDecide: (action: "approve" | "reject") => void;
}) {
  const canEdit = useCanEdit();
  const name = fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source;

  const [doubting, setDoubting] = useState(false);

  return (
    <Entry
      className="py-6 sm:py-7"
      aside={canEdit && (
        <div className="flex flex-wrap gap-2">
          {doubting ? (
            <>
              <p className="w-full text-sm text-foreground">Reject it? It will not come back to this list.</p>
              <Button size="sm" variant="danger" autoFocus loading={busy} disabled={disabled} onClick={() => onDecide("reject")} aria-label={`Yes, reject: ${name}`}>Yes, reject</Button>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setDoubting(false)}>Keep it</Button>
            </>
          ) : (
            <>
              <Button size="sm" loading={busy} disabled={disabled} onClick={() => onDecide("approve")} aria-label={`Approve: ${name}`}>Approve</Button>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setDoubting(true)} aria-label={`Reject: ${name}`}>Reject</Button>
            </>
          )}
        </div>
      )}
      margin={<><span>{formatDate(fact.created_at)}</span><span className="max-w-full break-words">{fact.document_title}</span></>}
    >
      <p className="text-lg font-semibold break-words text-foreground">{name}</p>
      {!fact.target && (
        <p className="mt-1 text-sm text-muted-foreground">A {nodeTypeLabel(fact.type).toLowerCase()} named in {fact.document_title}</p>
      )}
      {/* All of it goes into the memory, so all of it is shown. */}
      {Object.entries(fact.attributes).map(([key, value]) => (
        <p key={key} className="mt-1 text-sm break-words text-muted-foreground">{key}: {String(value)}</p>
      ))}
      {!fact.in_text && <Badge tone="warning" className="mt-2">This name is not in the document</Badge>}
      {fact.quote && <Passage verified={fact.in_text} quote={fact.quote} className="mt-3 max-w-prose" />}
      {failed && <p role="alert" className="mt-3 text-sm text-danger-emphasis">That was not recorded. {failed}</p>}
    </Entry>
  );
}
