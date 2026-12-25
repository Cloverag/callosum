"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ListChecks, Lock } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { serverMessage } from "@/lib/error-text";
import { factsApi, type Fact, type FactQueue } from "@/lib/facts";
import { nodeTypeLabel } from "@/lib/graph";
import type { ApiError } from "@/lib/http";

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

  async function decide(fact: Fact, action: "approve" | "reject") {
    setBusy(fact.id);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action);
      const left = (queue?.facts ?? []).filter((f) => f.id !== fact.id);
      // The server sends a page at a time, so an empty page may have another behind it.
      if (left.length === 0) await load();
      else setQueue((q) => q && { ...q, facts: left, total: q.total - 1 });
      setAnnouncement(action === "approve" ? "Fact approved." : "Fact rejected.");
      // The button that had focus has gone with its fact.
      listRef.current?.focus();
    } catch (e) {
      setFailed({ id: fact.id, text: serverMessage(asApiError(e)) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="p-8">
      <PageHeader
        title="Facts to approve"
        description="What the AI found in your documents. Nothing enters the memory until you approve it."
        icon={<ListChecks />}
      />
      <p aria-live="polite" className="sr-only">{announcement}</p>

      <div ref={listRef} tabIndex={-1} role="region" aria-label="Facts to approve" className="mt-6 focus-visible:outline-none">
        {error ? (
          <LoadFailed what="Facts" error={error} />
        ) : queue === null ? (
          <ListLoading what="facts" />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {queue.total > 0 && (
                <span>
                  <span className="tabular-nums text-foreground">{queue.total}</span> waiting
                  {queue.total > queue.facts.length && `, showing the first ${queue.facts.length}`}
                </span>
              )}
              {queue.withheld > 0 && (
                <Badge tone="warning">
                  <Lock className="size-3" aria-hidden /> {queue.withheld} above your clearance
                </Badge>
              )}
            </div>
            {queue.facts.length === 0 ? (
              <Card className="p-10 text-center">
                <p className="text-sm text-muted-foreground">
                  {queue.withheld > 0 ? "Nothing you can read is waiting." : "No facts are waiting yet. They appear here after a document is filed."}
                </p>
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <ul className="divide-y divide-border">
                  {queue.facts.map((f) => (
                    <FactRow
                      key={f.id}
                      fact={f}
                      busy={busy === f.id}
                      disabled={busy !== null}
                      failed={failed?.id === f.id ? failed.text : null}
                      onDecide={(action) => decide(f, action)}
                    />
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

function FactRow({ fact, busy, disabled, failed, onDecide }: {
  fact: Fact;
  busy: boolean;
  disabled: boolean;
  failed: string | null;
  onDecide: (action: "approve" | "reject") => void;
}) {
  const canEdit = useCanEdit();
  const name = fact.target ? `${fact.source} ${relation(fact.type)} ${fact.target}` : fact.source;

  return (
    <li className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
      <div className="min-w-0 flex-1 basis-[18rem]">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
          <span className="break-words">{fact.source}</span>
          {fact.target ? (
            <>
              <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                {relation(fact.type)} <ArrowRight className="size-3" aria-hidden />
              </span>
              <span className="break-words">{fact.target}</span>
            </>
          ) : (
            <Badge>{nodeTypeLabel(fact.type)}</Badge>
          )}
          {!fact.in_text && <Badge tone="warning">This name is not in the document</Badge>}
        </p>
        {/* All of it goes into the memory, so all of it is shown. */}
        {Object.entries(fact.attributes).map(([key, value]) => (
          <p key={key} className="mt-1 break-words text-xs text-muted-foreground">{key}: {String(value)}</p>
        ))}
        {fact.quote && (
          <blockquote className="mt-2 rounded-[10px] bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            “{fact.quote}”
          </blockquote>
        )}
        <p className="mt-2 text-xs text-subtle-foreground">From {fact.document_title}</p>
        {failed && <p role="alert" className="mt-2 text-xs text-danger-emphasis">That was not recorded. {failed}</p>}
      </div>
      {canEdit && (
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onDecide("reject")} aria-label={`Reject: ${name}`}>
            Reject
          </Button>
          <Button size="sm" variant="secondary" loading={busy} disabled={disabled} onClick={() => onDecide("approve")} aria-label={`Approve: ${name}`}>
            Approve
          </Button>
        </div>
      )}
    </li>
  );
}

/** `ASSIGNED_TO` reads as "assigned to". */
const relation = (type: string) => type.toLowerCase().replaceAll("_", " ");
