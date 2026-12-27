"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { LinesAround, SourceLine } from "@/components/source-text";
import { Passage } from "@/components/ui/passage";
import { SaveFailed } from "@/components/ui/save-failed";
import { boardMembersApi } from "@/lib/board-members";
import { serverMessage } from "@/lib/error-text";
import { factsApi, type Fact, type FactQueue } from "@/lib/facts";
import { nodeTypeLabel, sentence } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { DecideFact } from "./decide-fact";
import { useSaved } from "@/lib/saved";
import { formatDate } from "@/lib/utils";

/**
 * What the AI read in the documents, one fact at a time. Nothing here is in the memory yet,
 * and there is no "approve all": each one is a judgement somebody signs.
 */
export default function FactsPage() {
  const [queue, setQueue] = useState<FactQueue | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [failed, setFailed] = useState<{ id: string; error: ApiError } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  /** Left where they stand until the reader moves on: a list that closes up puts the next Approve under the same click. */
  const [decided, setDecided] = useState<Record<string, "approve" | "reject">>({});
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => factsApi.list().then(setQueue).catch((e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load]);
  useSaved(load);
  const [people, setPeople] = useState(new Set<string>());
  useEffect(() => void boardMembersApi.list({ active: "all" }).then((all) => setPeople(new Set(all.map((m) => m.full_name.toLowerCase()))), () => {}), []);

  async function decide(fact: Fact, action: "approve" | "reject") {
    if (busy) return; // one at a time, without greying out the others
    setBusy(fact.id);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action);
      const settled = { ...decided, [fact.id]: action };
      setAnnouncement(`${action === "approve" ? "Approved" : "Rejected"}: ${nameOf(fact)}.`);
      // The next ones, once all of these are done.
      if (queue && waitingIn(queue, settled) > 0 && queue.facts.every((f) => settled[f.id])) {
        await load();
        setDecided({});
      } else setDecided(settled);
      // The button that had focus has gone. On to the next one, or to the list when there is none.
      setTimeout(() => {
        const row = document.getElementById(`fact-${fact.id}`);
        const rest = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-approve]") ?? [])];
        (rest.find((b) => row && row.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ?? rest[0] ?? listRef.current)?.focus({ preventScroll: rest.length === 0 });
      });
    } catch (e) {
      const error = asApiError(e);
      setFailed({ id: fact.id, error });
      // Somebody else decided it, or what it needs is not there yet: show how things stand now.
      if (error.status === 409 || error.status === 404) await load();
    } finally {
      setBusy(null);
    }
  }

  const waiting = queue ? waitingIn(queue, decided) : 0;

  return (
    <div className="page">
      <PageHeader
        title="Facts to approve"
        description="What the AI found in your documents. Nothing enters the memory until you approve it, and then it stays. For a name, check that it is real and spelled right. For a statement, check it against the marked words."
      />
      <Said>{announcement}</Said>
      {failed && queue && !queue.facts.some((f) => f.id === failed.id) && <p role="alert" className="mt-4 text-sm text-foreground">That one is settled already, so it has left this list. {serverMessage(failed.error)}</p>}

      <div ref={listRef} tabIndex={-1} role="region" aria-label="Facts to approve" className="mt-6 rounded-(--radius-card) focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-4 focus-visible:ring-offset-surface focus-visible:outline-none">
        {error ? (
          <LoadFailed what="Facts" error={error} />
        ) : queue === null ? (
          <ListLoading what="facts" />
        ) : (
          <>
            {(queue.facts.length > 0 || queue.withheld > 0) && (
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {waiting === 0 && queue.facts.length > 0 && (
                  <span className="text-foreground">All done. <Link href="/memory" className="font-medium text-accent-emphasis underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">See them in Memory</Link></span>
                )}
                {waiting > 0 && (
                  <span>{waiting} waiting{queue.total > queue.facts.length && `, showing the first ${queue.facts.length}`}</span>
                )}
                {queue.withheld > 0 && <Badge tone="warning">{queue.withheld} above your clearance</Badge>}
                {queue.facts.some((f) => f.quote) && <span className="text-xs">Marked words were found, letter for letter, in the document.</span>}
              </div>
            )}
            {queue.facts.length === 0 ? (
              <EmptyList title={queue.withheld > 0 ? "Nothing you can read is waiting." : "No facts are waiting yet."}>
                {queue.withheld === 0 && <><Link href="/documents" className="text-accent-emphasis underline underline-offset-2">Add a document</Link>, and what the AI finds in it appears here.</>}
              </EmptyList>
            ) : (
              <Card>
                <ul className="divide-y divide-border">
                  {queue.facts.map((f) => (
                    <li key={f.id} id={`fact-${f.id}`}>
                      <FactEntry
                        fact={f}
                        onBoard={f.type === "Person" && people.has(f.source.toLowerCase())}
                        decided={decided[f.id]}
                        busy={busy === f.id}
                        disabled={busy === f.id}
                        failed={failed?.id === f.id ? failed.error : null}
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

/** A list that was read again has left out what was decided before, so only what still stands in it is taken off. */
const waitingIn = (queue: FactQueue, decided: Record<string, unknown>) => queue.total - queue.facts.filter((f) => decided[f.id]).length;

const nameOf = (fact: Fact) => (fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source);

function FactEntry({ fact, onBoard, decided, busy, disabled, failed, onDecide }: {
  fact: Fact;
  onBoard: boolean;
  decided?: "approve" | "reject";
  busy: boolean;
  disabled: boolean;
  failed: ApiError | null;
  onDecide: (action: "approve" | "reject") => void;
}) {
  const canEdit = useCanEdit();
  const name = nameOf(fact);

  return (
    <Entry
      className="py-6 sm:py-7"
      actions={decided
        ? <div className="flex min-h-8 items-center max-sm:min-h-11"><Badge tone={decided === "approve" ? "success" : "neutral"}>{decided === "approve" ? "Approved" : "Rejected"}</Badge></div>
        : canEdit && <DecideFact name={name} busy={busy} disabled={disabled} onDecide={onDecide} />}
      margin={<><span>{formatDate(fact.created_at)}</span><DocumentLink id={fact.document_id}>{fact.document_title}</DocumentLink></>}
    >
      <p className="text-lg font-semibold break-words text-foreground">{name}</p>
      {!fact.target && (
        <p className="mt-1 text-sm text-muted-foreground">{nodeTypeLabel(fact.type)}{onBoard && ", and the same name is on your People list"}. {fact.in_text && "Its name is in the document, spelled this way:"}</p>
      )}
      {/* All of it goes into the memory, so all of it is shown. */}
      {Object.entries(fact.attributes).map(([key, value]) => (
        <p key={key} className="mt-1 text-sm break-words text-muted-foreground">{key}: {String(value)}</p>
      ))}
      {!fact.in_text && <Badge tone="warning" className="mt-2">This name is not in the document</Badge>}
      {fact.quote && <Passage verified={fact.in_text} quote={fact.quote} source={fact.speaker && `Under “${fact.speaker}:” in the transcript`} className="mt-3 max-w-prose" />}
      {fact.line && <SourceLine line={fact.line} words={fact.source} className="mt-3 max-w-prose" />}
      {(fact.quote || fact.in_text) && <LinesAround documentId={fact.document_id} words={fact.quote ?? fact.source} />}
      {failed && <p role="alert" className="mt-3 text-sm text-danger-emphasis"><SaveFailed error={failed} what="recorded" /></p>}
    </Entry>
  );
}
