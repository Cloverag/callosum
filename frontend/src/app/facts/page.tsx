"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { SameName } from "./same-name";
import { useSaved } from "@/lib/saved";
import { formatDate } from "@/lib/utils";

/** Ticked with the others by "Select all shown"? Not when something about it needs a look of its own. */
const isPlain = (fact: Fact) => fact.in_text && !fact.replaced && fact.twins.length === 0;

/**
 * What the AI read in the documents. Nothing here is in the memory yet. A person approves one fact, or
 * ticks several and approves those: each is still signed on its own, and what was not ticked still waits.
 */
export default function FactsPage() {
  const [queue, setQueue] = useState<FactQueue | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [failed, setFailed] = useState<{ id: string; error: ApiError } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  /** Left where they stand until the reader moves on: a list that closes up puts the next Approve under the same click. */
  const [decided, setDecided] = useState<Record<string, "approve" | "reject">>({});
  /** How many were rejected here, so that the list of them is read again. */
  const [rejections, setRejections] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  /** The ticked ones, or null while facts are decided one at a time. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  /** Why a ticked one could not be approved. */
  const [left, setLeft] = useState<Record<string, string>>({});
  const canEdit = useCanEdit();

  const load = useCallback(() => factsApi.list().then(setQueue).catch((e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load]);
  useSaved(load);
  const [people, setPeople] = useState(new Set<string>());
  useEffect(() => void boardMembersApi.list({ active: "all" }).then((all) => setPeople(new Set(all.map((m) => m.full_name.toLowerCase()))), () => {}), []);

  async function settle(settled: typeof decided) {
    // The next ones, once all of these are done.
    if (queue && waitingIn(queue, settled) > 0 && queue.facts.every((f) => settled[f.id])) {
      await load();
      setDecided({});
    } else setDecided(settled);
  }

  async function approvePicked() {
    if (busy || !picked?.size) return;
    setBusy("several");
    setFailed(null);
    setLeft({});
    try {
      const got = await factsApi.approveSeveral([...picked]);
      setLeft(Object.fromEntries(got.left.map((l) => [l.id, l.why])));
      // By name: one that somebody else settled leaves the list, and would be gone without a word.
      const kept = got.left.map((l) => queue?.facts.find((f) => f.id === l.id)).filter((f) => !!f).map(nameOf);
      setAnnouncement(`${got.approved.length} approved${got.left.length > 0 ? `, ${got.left.length} could not be: ${new Intl.ListFormat("en").format(kept)}` : ""}.`);
      if (got.left.length > 0) {
        // Somebody else may have decided some of them: only what still waits stays, and stays ticked.
        const now = await factsApi.list();
        setQueue(now);
        setDecided({});
        setPicked(new Set(got.left.map((l) => l.id).filter((id) => now.facts.some((f) => f.id === id))));
      } else {
        setPicked(null);
        await settle({ ...decided, ...Object.fromEntries(got.approved.map((id) => [id, "approve" as const])) });
      }
      listRef.current?.focus({ preventScroll: true }); // the button that had focus may have gone
    } catch (e) {
      setFailed({ id: "several", error: asApiError(e) });
    } finally {
      setBusy(null);
    }
  }

  async function decide(fact: Fact, action: "approve" | "reject", reason?: string) {
    if (busy) return; // one at a time, without greying out the others
    setBusy(fact.id);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action, reason);
      if (action === "reject") setRejections((n) => n + 1);
      setAnnouncement(`${action === "approve" ? "Approved" : "Rejected"}: ${nameOf(fact)}.`);
      await settle({ ...decided, [fact.id]: action });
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

  async function keep(fact: Fact) {
    if (busy || !queue) return;
    setBusy(fact.id);
    setFailed(null);
    try {
      const gone = await factsApi.keepOnly(fact);
      setRejections((n) => n + 1);
      setAnnouncement(`${fact.source} is kept as ${nodeTypeLabel(fact.type)}. Approve it when you are ready.`);
      // Those further down than this page reaches are not in the list, and wait no more either.
      const beyond = gone.filter((id) => !queue.facts.some((f) => f.id === id)).length;
      setQueue({ ...queue, total: queue.total - beyond });
      if (picked) setPicked(new Set([...picked].filter((id) => !gone.includes(id))));
      setDecided({ ...decided, ...Object.fromEntries(gone.map((id) => [id, "reject" as const])) });
      setTimeout(() => document.getElementById(`fact-${fact.id}`)?.querySelector<HTMLElement>("[data-approve]")?.focus({ preventScroll: true }));
    } catch (e) {
      setFailed({ id: fact.id, error: asApiError(e) });
      await load(); // some of them may be settled, by this or by somebody else
    } finally {
      setBusy(null);
    }
  }

  /** As things stand after what was decided here. */
  const now = (fact: Fact): Fact => ({
    ...fact,
    twins: fact.twins.map((t) => ({ ...t, waiting: t.waiting.filter((id) => !decided[id]), approved: t.approved || t.waiting.some((id) => decided[id] === "approve") }))
      .filter((t) => t.approved || t.waiting.length > 0),
  });
  const waiting = queue ? waitingIn(queue, decided) : 0;
  const shown = queue?.facts.filter((f) => !decided[f.id]).map(now) ?? [];
  const plain = shown.filter(isPlain);

  return (
    <div className="page">
      <PageHeader
        title="Facts to approve"
        description={canEdit
          ? "What the AI found in your documents. Nothing enters the memory until you approve it, and then it stays. For a name, check that it is real and spelled right. For a statement, check it against the marked words."
          : "What the AI found in your documents. A founder, an admin or an executive checks each one, and only then does it enter the memory."}
      />
      <Said>{announcement}</Said>
      {failed && failed.id !== "several" && queue && !queue.facts.some((f) => f.id === failed.id) && <p role="alert" className="mt-4 text-sm text-foreground">That one is settled already, so it has left this list. {serverMessage(failed.error)}</p>}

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
                {canEdit && !picked && shown.length > 1 && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setPicked(new Set())}>Select several</Button>}
              </div>
            )}
            {picked && (
              <div role="group" aria-label="Approve several facts" className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-(--radius-card) border border-border bg-surface-raised px-4 py-3 text-sm">
                <span className="mr-auto text-foreground">{picked.size} selected</span>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setPicked(new Set(plain.map((f) => f.id)))}>Select all shown</Button>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => { setPicked(null); setLeft({}); setFailed(null); }}>Cancel</Button>
                <Button size="sm" loading={busy === "several"} disabled={picked.size === 0} onClick={approvePicked}>Approve {picked.size} {picked.size === 1 ? "fact" : "facts"}</Button>
                <p className="w-full text-xs text-muted-foreground">
                  You sign each one you tick.{plain.length < shown.length && ` “Select all shown” leaves out ${shown.length - plain.length} that ${shown.length - plain.length === 1 ? "needs" : "need"} a look: not in the document, from a replaced one, or one name with two types.`}
                </p>
                {failed?.id === "several" && <p role="alert" className="w-full text-sm text-danger-emphasis"><SaveFailed error={failed.error} what="recorded" /></p>}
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
                        fact={now(f)}
                        onKeep={() => keep(now(f))}
                        onBoard={f.type === "Person" && people.has(f.source.toLowerCase())}
                        decided={decided[f.id]}
                        busy={busy === f.id}
                        disabled={busy === f.id}
                        failed={failed?.id === f.id ? failed.error : null}
                        left={left[f.id]}
                        picked={picked && picked.has(f.id)}
                        onPick={(on) => setPicked((was) => {
                          const next = new Set(was);
                          if (on) next.add(f.id);
                          else next.delete(f.id);
                          return next;
                        })}
                        onDecide={(action, reason) => decide(f, action, reason)}
                      />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>

      <Rejected
        rejections={rejections}
        onReturned={(fact) => {
          // It is waiting again, so it no longer stands in the list as rejected.
          setDecided((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== fact.id)));
          setAnnouncement(`Back in the queue: ${nameOf(fact)}.`);
          void load();
        }}
      />
    </div>
  );
}

/** What somebody turned down. Closed, and not read, until asked for. */
function Rejected(props: { rejections: number; onReturned: (fact: Fact) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-8" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-1 text-lg font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Rejected</summary>
      {open && <RejectedList {...props} />}
    </details>
  );
}

function RejectedList({ rejections, onReturned }: { rejections: number; onReturned: (fact: Fact) => void }) {
  const canEdit = useCanEdit();
  const [list, setList] = useState<Awaited<ReturnType<typeof factsApi.rejected>> | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; error: ApiError } | null>(null);
  const here = useRef<HTMLDivElement>(null);
  const load = useCallback(() => factsApi.rejected().then((got) => {
    setList(got);
    setError(null);
  }, (e) => setError(asApiError(e))), []);
  useEffect(() => void load(), [load, rejections]);
  useSaved(load);

  async function putBack(fact: Fact) {
    if (busy) return;
    setBusy(fact.id);
    setFailed(null);
    try {
      await factsApi.putBack(fact.id);
      await load();
      onReturned(fact);
      here.current?.focus(); // the button that had focus has gone
    } catch (e) {
      const error = asApiError(e);
      setFailed({ id: fact.id, error });
      if (error.status === 409 || error.status === 404) await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div ref={here} tabIndex={-1} className="mt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      {error ? (
        <LoadFailed what="Rejected facts" error={error} />
      ) : !list ? (
        <ListLoading what="rejected facts" />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>{list.total === 0 ? "No rejected fact that you can read." : `${list.total} rejected${list.total > list.facts.length ? `, showing the newest ${list.facts.length}` : ""}`}</span>
            {list.withheld > 0 && <Badge tone="warning">{list.withheld} above your clearance</Badge>}
          </div>
          {failed && !list.facts.some((f) => f.id === failed.id) && <p role="alert" className="mb-3 text-sm text-foreground">That one has left this list. {serverMessage(failed.error)}</p>}
          {list.facts.length > 0 && (
            <Card>
              <ul className="divide-y divide-border">
                {list.facts.map((f) => (
                  <li key={f.id}>
                    <Entry
                      className="py-4"
                      margin={<>{f.decided_at && <span>{formatDate(f.decided_at)}</span>}<DocumentLink id={f.document_id}>{f.document_title}</DocumentLink></>}
                      actions={canEdit && <Button size="sm" variant="secondary" loading={busy === f.id} onClick={() => putBack(f)} aria-label={`Put back for review: ${nameOf(f)}`}>Put back for review</Button>}
                    >
                      <p className="font-semibold break-words text-foreground">{nameOf(f)}</p>
                      <p className="mt-1 text-sm break-words text-muted-foreground">Rejected by {f.decided_by ?? "somebody no longer named"}. {f.reason ? `Why: ${f.reason}` : "No reason was given."}</p>
                      {failed?.id === f.id && <p role="alert" className="mt-2 text-sm text-danger-emphasis"><SaveFailed error={failed.error} what="put back" /></p>}
                    </Entry>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

/** A list that was read again has left out what was decided before, so only what still stands in it is taken off. */
const waitingIn = (queue: FactQueue, decided: Record<string, unknown>) => queue.total - queue.facts.filter((f) => decided[f.id]).length;

const nameOf = (fact: Fact) => (fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source);

function FactEntry({ fact, onKeep, onBoard, decided, busy, disabled, failed, left, picked, onPick, onDecide }: {
  fact: Fact;
  /** Turns down the same name under every other type. */
  onKeep: () => void;
  onBoard: boolean;
  decided?: "approve" | "reject";
  busy: boolean;
  disabled: boolean;
  failed: ApiError | null;
  /** Why it could not be approved with the others. */
  left?: string;
  /** Null while facts are decided one at a time. */
  picked: boolean | null;
  onPick: (on: boolean) => void;
  onDecide: (action: "approve" | "reject", reason?: string) => void;
}) {
  const canEdit = useCanEdit();
  const name = nameOf(fact);

  return (
    <Entry
      className="py-6 sm:py-7"
      actions={decided
        ? <div className="flex min-h-8 items-center max-sm:min-h-11"><Badge tone={decided === "approve" ? "success" : "neutral"}>{decided === "approve" ? "Approved" : "Rejected"}</Badge></div>
        : picked !== null
          ? (
            <label className="flex min-h-8 items-center gap-2 text-sm text-foreground max-sm:min-h-11">
              <input type="checkbox" className="size-5 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Select: ${name}`} />
              Select
            </label>
          )
          : canEdit && <DecideFact name={name} busy={busy} disabled={disabled} onDecide={onDecide} />}
      margin={<><span>{formatDate(fact.created_at)}</span><DocumentLink id={fact.document_id}>{fact.document_title}</DocumentLink>{fact.replaced && <Badge tone="warning" className="whitespace-normal">Replaced by a newer version</Badge>}</>}
    >
      <p className="text-lg font-semibold break-words text-foreground">{name}</p>
      {!fact.target && (
        <p className="mt-1 text-sm text-muted-foreground">{nodeTypeLabel(fact.type)}{onBoard && ", and the same name is on your People list"}. {fact.in_text && "Its name is in the document, spelled this way:"}</p>
      )}
      {/* All of it goes into the memory, so all of it is shown. */}
      {Object.entries(fact.attributes).map(([key, value]) => (
        <p key={key} className="mt-1 text-sm break-words text-muted-foreground">{key.charAt(0).toUpperCase() + key.slice(1).replaceAll("_", " ")}: {String(value)}</p>
      ))}
      {!fact.in_text && <Badge tone="warning" className="mt-2">This name is not in the document</Badge>}
      {fact.quote && <Passage verified={fact.in_text} quote={fact.quote} source={fact.speaker && `Under “${fact.speaker}:” in the transcript`} className="mt-3 max-w-prose" />}
      {fact.line && <SourceLine line={fact.line} words={fact.source} className="mt-3 max-w-prose" />}
      {(fact.quote || fact.in_text) && <LinesAround documentId={fact.document_id} words={fact.quote ?? fact.source} />}
      {!decided && <SameName fact={fact} busy={busy} onKeep={canEdit ? onKeep : undefined} />}
      {failed && <p role="alert" className="mt-3 text-sm text-danger-emphasis"><SaveFailed error={failed} what="recorded" /></p>}
      {left && <p className="mt-3 text-sm text-danger-emphasis">Not approved. {left}</p>}
    </Entry>
  );
}
