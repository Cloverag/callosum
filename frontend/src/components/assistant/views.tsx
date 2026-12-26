"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { asApiError } from "@/components/ui/load-failed";
import { DocumentLink } from "@/components/ui/document-link";
import { Monogram } from "@/components/ui/monogram";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { CopyReminder } from "@/components/copy-reminder";
import { boardMembersApi, nameOf } from "@/lib/board-members";
import { formatDayFull, formatTime, startOfDay } from "@/lib/calendar";
import { matching, type ViewId } from "@/lib/commands";
import { COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE, commitmentsApi, isOverdue, todayLocal, type Commitment, type CommitmentProgress } from "@/lib/commitments";
import { DECISION_STATUS_LABEL, DECISION_STATUS_TONE, STANCE_LABEL, decisionsApi, type Decision, type DecisionOutcome } from "@/lib/decisions";
import { documentsApi } from "@/lib/documents";
import { loadFailedText, serverMessage } from "@/lib/error-text";
import { factsApi } from "@/lib/facts";
import { graphApi, isProved, nodeTypeLabel, proofsOf, sentence, type GraphView } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { meetingsApi, scheduledOnly } from "@/lib/meetings";
import { outcomeFields, progressFields } from "@/lib/record-fields";
import { announceSaved, useSaved } from "@/lib/saved";
import { cn, formatDate, formatDay } from "@/lib/utils";
import { DecideFact } from "@/app/facts/decide-fact";
import { Proof } from "@/app/memory/proof";

/** Reads a list now, and again whenever something is saved. `read` must be stable. */
function useLive<T>(read: () => Promise<T>): { data?: T; error?: ApiError } {
  const [state, setState] = useState<{ data?: T; error?: ApiError }>({});
  const load = useCallback(() => read().then((data) => setState({ data }), (e) => setState({ error: asApiError(e) })), [read]);
  useEffect(() => void load(), [load]);
  useSaved(load);
  return state;
}

const MOST = 5;
const link = "font-medium text-foreground underline-offset-4 break-words hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
const textLink = "inline-block py-0.5 text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** Every view says how many there are in a sentence, lists the first few, and links to the rest. */
function View({ what, read, says, more, children }: {
  what: string;
  read: { data?: unknown; error?: ApiError };
  says: string;
  more?: { href: string; label: string };
  children?: ReactNode;
}) {
  if (read.error) return <p role="alert" className="text-sm text-danger-emphasis">{loadFailedText(what, read.error)}</p>;
  if (!read.data) return <p className="text-sm text-muted-foreground">Reading your record…</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground">{says}</p>
      {children}
      {more && <Link href={more.href} className={textLink}>{more.label}</Link>}
    </div>
  );
}

const Rows = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y divide-border overflow-hidden rounded-(--radius-card) border border-border bg-surface-raised">{children}</ul>
);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const readCommitments = () => Promise.all([commitmentsApi.list({ open_only: true }), boardMembersApi.list({ active: "all" })]);

function Commitments() {
  const read = useLive(readCommitments);
  const canEdit = useCanEdit();
  const [updating, setUpdating] = useState<Commitment | null>(null);
  const [all, members] = read.data ?? [[], []];
  const today = todayLocal();
  const late = all.filter((c) => isOverdue(c, today)).length;
  // Soonest first, so what is late leads. No date sorts last.
  const rows = [...all].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, MOST);

  return (
    <View
      what="Commitments"
      read={read}
      says={all.length === 0 ? "Nothing is outstanding. Every commitment is done." : `${plural(all.length, "commitment")} still open${late ? `, and ${late} overdue` : ", none overdue"}.`}
      more={{ href: "/commitments", label: "All commitments" }}
    >
      {rows.length > 0 && (
        <Rows>
          {rows.map((c) => {
            const owner = nameOf(c.owner_board_member_id, members);
            const overdue = isOverdue(c, today);
            return (
              <li key={c.id} className="flex gap-3 p-3">
                {owner && <Monogram name={owner} />}
                <div className="min-w-0 flex-1 text-sm">
                  <Link href={`/commitments#${c.id}`} className={link}>{c.title}</Link>
                  <p className={cn("mt-0.5 text-xs text-muted-foreground", overdue && "font-medium text-danger-emphasis")}>
                    {owner ?? "Owner not in the visible directory"}, {c.due_date ? `${overdue ? "was due" : "due"} ${formatDay(c.due_date)}` : "no due date"}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <Badge tone={COMMITMENT_STATUS_TONE[c.status]}>{COMMITMENT_STATUS_LABEL[c.status]}</Badge>
                    {canEdit && (
                      <span className="flex flex-wrap gap-2">
                        {overdue && owner && c.due_date && <CopyReminder title={c.title} owner={owner} due={c.due_date} />}
                        <Button size="sm" variant="secondary" onClick={() => setUpdating(c)} aria-label={`Record update: ${c.title}`}>Record update</Button>
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </Rows>
      )}
      {updating && (
        <RecordDialog
          title="Record an update"
          description="It is added to the trail and cannot be edited afterwards."
          fields={progressFields(updating)}
          onSave={async (values) => {
            await commitmentsApi.update(updating.id, { expected_version: updating.version, ...values } as CommitmentProgress);
            setUpdating(null);
            announceSaved();
          }}
          onStale={announceSaved}
          onClose={() => setUpdating(null)}
        />
      )}
    </View>
  );
}

const readDecisions = () => decisionsApi.list();

function Decisions() {
  const read = useLive(readDecisions);
  const canEdit = useCanEdit();
  const [settling, setSettling] = useState<Decision | null>(null);
  const all = read.data ?? [];
  const waiting = all.filter((d) => d.status === "proposed").length;
  // What still needs an outcome first; the sort is stable, so newest first holds within each group.
  const rows = [...all].sort((a, b) => Number(b.status === "proposed") - Number(a.status === "proposed")).slice(0, MOST);

  return (
    <View
      what="Decisions"
      read={read}
      says={all.length === 0 ? "No decisions are on record yet." : `${plural(all.length, "decision")} on record${waiting ? `, and ${waiting} waiting for an outcome` : ", all of them settled"}.`}
      more={{ href: "/decisions", label: "All decisions" }}
    >
      {rows.length > 0 && (
        <Rows>
          {rows.map((d) => (
            <li key={d.id} className="p-3 text-sm">
              <Link href={`/decisions#${d.id}`} className={link}>{d.title}</Link>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <Badge tone={DECISION_STATUS_TONE[d.status]}>{DECISION_STATUS_LABEL[d.status]}</Badge>
                {canEdit && d.status === "proposed" && <Button size="sm" variant="secondary" onClick={() => setSettling(d)} aria-label={`Record outcome: ${d.title}`}>Record outcome</Button>}
              </div>
            </li>
          ))}
        </Rows>
      )}
      {settling && (
        <RecordDialog
          title="Record the outcome"
          saveLabel="Record outcome"
          description="This cannot be undone. An approved decision can only be replaced by a new one."
          fields={outcomeFields}
          onSave={async (values) => {
            await decisionsApi.settle(settling.id, values.new_status as DecisionOutcome, settling.version);
            setSettling(null);
            announceSaved();
          }}
          onStale={announceSaved}
          onClose={() => setSettling(null)}
        />
      )}
    </View>
  );
}

const readFacts = () => factsApi.list();

/** One at a time, as on the page: each is a judgement somebody signs. */
function Facts() {
  const read = useLive(readFacts);
  const canEdit = useCanEdit();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** What was just decided. It keeps its place until the reader asks for the next, or a second click would decide that one unread. */
  const [done, setDone] = useState<string | null>(null);
  const total = read.data?.total ?? 0;
  const fact = done ? undefined : read.data?.facts[0];
  const name = fact && (fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source);

  async function decide(action: "approve" | "reject") {
    if (!fact) return;
    setBusy(true);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action);
      setDone(`${action === "approve" ? "Approved" : "Rejected"}: ${name}.`);
      announceSaved();
    } catch (e) {
      setFailed(`That was not recorded. ${serverMessage(asApiError(e))}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      what="Facts"
      read={read}
      says={done ?? (total === 0 ? (read.data?.withheld ? "Nothing you can read is waiting." : "No facts are waiting for approval.") : `${plural(total, "fact")} waiting. ${total === 1 ? "Here it is" : "Here is the first"}.`)}
      more={{ href: "/facts", label: "All facts to approve" }}
    >
      {fact && (
        <div className="rounded-(--radius-card) border border-border bg-surface-raised p-4">
          <p className="font-semibold break-words text-foreground">{name}</p>
          <p className="mt-0.5 text-xs break-words text-muted-foreground">
            {!fact.target && `A ${nodeTypeLabel(fact.type).toLowerCase()}. `}From <DocumentLink id={fact.document_id}>{fact.document_title}</DocumentLink>, {formatDate(fact.created_at)}
          </p>
          {/* All of it goes into the memory, so all of it is shown. */}
          {Object.entries(fact.attributes).map(([key, value]) => (
            <p key={key} className="mt-1 text-sm break-words text-muted-foreground">{key}: {String(value)}</p>
          ))}
          {!fact.in_text && <Badge tone="warning" className="mt-2">This name is not in the document</Badge>}
          {fact.quote && <Passage verified={fact.in_text} quote={fact.quote} className="mt-3" />}
          {canEdit && (
            <div className="mt-4"><DecideFact key={fact.id} name={name!} busy={busy} disabled={busy} onDecide={decide} /></div>
          )}
        </div>
      )}
      {done && total > 0 && <Button size="sm" variant="secondary" onClick={() => setDone(null)}>Show the next fact, {total} waiting</Button>}
      {failed && <p role="alert" className="text-sm text-danger-emphasis">{failed}</p>}
    </View>
  );
}

const readNext = async () => {
  const now = startOfDay(new Date());
  const ahead = scheduledOnly(await meetingsApi.list()).filter((m) => new Date(m.scheduled_start) >= now && m.status !== "cancelled" && m.status !== "completed");
  return { next: ahead.sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))[0] };
};

function NextMeeting() {
  const read = useLive(readNext);
  const canEdit = useCanEdit();
  const m = read.data?.next;
  return (
    <View
      what="Meetings"
      read={read}
      says={m ? `${m.title} is next: ${formatDayFull(new Date(m.scheduled_start))}, ${formatTime(m.scheduled_start)} – ${formatTime(m.scheduled_end)}${m.location ? `, ${m.location}` : ""}.` : "No meeting is planned."}
      more={m ? undefined : { href: "/calendar", label: "Open the calendar" }}
    >
      {m && (
        <div className="flex flex-wrap gap-2">
          {canEdit && <Link href="/prepare" className={buttonVariants({ size: "sm" })}>Prepare meeting</Link>}
          <Link href={`/meetings/${m.id}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>Open meeting</Link>
        </div>
      )}
    </View>
  );
}

const readNeeds = async (canEdit: boolean) => {
  const [commitments, decisions, facts, { next }] = await Promise.all([
    commitmentsApi.list({ open_only: true }), decisionsApi.list(), canEdit ? factsApi.list() : null, readNext(),
  ]);
  return {
    late: commitments.filter((c) => isOverdue(c, todayLocal())).length,
    waiting: decisions.filter((d) => d.status === "proposed").length,
    facts: facts?.total ?? 0,
    next,
  };
};

function Needs({ say }: { say: (text: string) => void }) {
  const canEdit = useCanEdit();
  const read = useLive(useCallback(() => readNeeds(canEdit), [canEdit]));
  const n = read.data;
  const rows = n ? [
    n.late && { text: `${plural(n.late, "commitment")} overdue`, ask: "Show overdue commitments", go: "Chase" },
    n.waiting && { text: `${plural(n.waiting, "decision")} waiting for an outcome`, ask: "Show decisions", go: "Settle" },
    n.facts && { text: `${plural(n.facts, "fact")} to approve`, ask: "Approve facts", go: "Review" },
    n.next && { text: `${n.next.title}, ${formatDate(n.next.scheduled_start)}`, ask: "Show the next meeting", go: "Prepare" },
  ].filter((r) => !!r) : [];
  return (
    <View what="What needs you" read={read} says={rows.length === 0 ? "Nothing is waiting for you." : "This is waiting for you:"}>
      {rows.length > 0 && (
        <Rows>
          {rows.map((r) => (
            <li key={r.ask} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span className="min-w-0 break-words text-foreground">{r.text}</span>
              <Button size="sm" variant="secondary" onClick={() => say(r.ask)} aria-label={`${r.go}: ${r.text}`}>{r.go}</Button>
            </li>
          ))}
        </Rows>
      )}
    </View>
  );
}

const HELP = ["What needs me?", "What has the board decided, and who approved it?", "Show overdue commitments", "Approve facts", "Add a commitment to send the forecast", "Schedule a meeting", "Open Board packs"];

function Help({ say, says = "Ask anything about your board’s record, or say what to do. For example:" }: { say: (text: string) => void; says?: string }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-foreground">{says}</p>
      <ul className="space-y-1">
        {HELP.map((h) => <li key={h}><button type="button" onClick={() => say(h)} className={cn(textLink, "text-left")}>{h}</button></li>)}
      </ul>
    </div>
  );
}

/** Live lists from the record, with their actions. No AI writes any of this. */
export function AssistantView({ view, say }: { view: ViewId; say: (text: string) => void }) {
  if (view === "commitments") return <Commitments />;
  if (view === "decisions") return <Decisions />;
  if (view === "facts") return <Facts />;
  if (view === "meeting") return <NextMeeting />;
  if (view === "needs") return <Needs say={say} />;
  if (view === "decided" || view === "opposed" || view === "reversed") return <FromTheRecord ask={view} />;
  return <Help say={say} />;
}

const orNone = <T,>(read: Promise<T[]>) => read.catch((): T[] => []);

/** One list failing must not hide what the others hold. */
const readAll = async () => {
  const [graph, decisions, commitments, meetings, documents] = await Promise.all([
    graphApi.get().catch(() => null), orNone(decisionsApi.list()), orNone(commitmentsApi.list()), orNone(meetingsApi.list()), orNone(documentsApi.list()),
  ]);
  return {
    graph,
    decisions: decisions.map((d) => ({ d, words: `${d.title} ${d.rationale ?? ""}` })),
    // A merged name is a person's choice, not something the board said, and a quote that is only a name says nothing.
    proofs: (graph?.edges ?? []).filter((e) => e.quote.split(" ").length > 3 && e.relation !== "ALIAS_OF").map((edge) => ({ edge, words: `${sentence(edge.sourceLabel, edge.relation, edge.targetLabel)} ${edge.quote}` })),
    records: [
      ...commitments.map((c) => ({ id: c.id, kind: "Commitment", title: c.title, href: `/commitments#${c.id}`, words: `${c.title} ${c.detail ?? ""}` })),
      ...meetings.map((m) => ({ id: m.id, kind: "Meeting", title: m.title, href: `/meetings/${m.id}`, words: m.title })),
      ...documents.map((d) => ({ id: d.id, kind: "Document", title: d.title, href: `/documents/${d.id}`, words: d.title })),
    ],
  };
};

/**
 * What the record itself says in the words of the question: the decision with its reason and who stood
 * where, then approved facts with their proof, then the rest. Found by matching words, not by the AI,
 * and it says so. It is here at once, and it is all there is when the AI is down.
 */
export function Matches({ question, title, say }: { question: string; title: string; /** Offers what can be asked when nothing matches. Absent while an answer may still come. */ say?: (text: string) => void }) {
  const { data } = useLive(readAll);
  if (!data) return null;
  const decisions = matching(question, data.decisions, 2);
  // Said already under the decision it belongs to.
  const shown = new Set(decisions.flatMap(({ d }) => proofsOf(data.graph, d.title).map((e) => e.id)));
  const proofs = matching(question, data.proofs.filter(({ edge }) => !shown.has(edge.id)), decisions.length > 0 ? 1 : 3);
  const records = matching(question, data.records, 3);
  if (decisions.length + proofs.length + records.length === 0) return say ? <Help says="Nothing on record uses these words. You can ask these at any time:" say={say} /> : null;
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{title}</p>
      {decisions.map(({ d }) => <DecisionAnswer key={d.id} decision={d} graph={data.graph} />)}
      {proofs.map(({ edge }) => <Proof key={edge.id} edge={edge} />)}
      {records.length > 0 && (
        <Rows>
          {records.map((r) => (
            <li key={r.id} className="p-3 text-sm">
              <Link href={r.href} className={link}>{r.title}</Link>
              <p className="mt-0.5 text-xs text-muted-foreground">{r.kind}</p>
            </li>
          ))}
        </Rows>
      )}
    </div>
  );
}

const readDecided = () => Promise.all([decisionsApi.list(), graphApi.get().catch(() => null)]);

/** The questions a board asks most, read straight from the record: whole, exact, and there when the AI is not. */
function FromTheRecord({ ask }: { ask: "decided" | "opposed" | "reversed" }) {
  const read = useLive(readDecided);
  const [all, graph] = read.data ?? [[], null];
  const holds = {
    decided: (d: Decision) => d.status === "approved",
    opposed: (d: Decision) => d.stances.some((s) => s.stance === "OPPOSED"),
    reversed: (d: Decision) => d.status === "superseded",
  }[ask];
  const found = all.filter(holds);
  // What the documents prove and the board's own record does not say.
  const relation = { decided: null, opposed: "OPPOSED", reversed: "SUPERSEDES" }[ask];
  const told = new Set(found.map((d) => d.title));
  const proofs = (graph?.edges ?? []).filter((e) => e.relation === relation && e.quote && !told.has(e.targetLabel));
  const n = found.length + proofs.length;
  const says = {
    decided: n ? `The board has approved ${plural(n, "decision")}.` : "No decision is approved yet.",
    opposed: n ? `${plural(n, "decision")} on record ${n === 1 ? "was" : "were"} opposed.` : "Nobody is on record as opposing a decision.",
    reversed: n ? `${plural(n, "decision")} on record ${n === 1 ? "was" : "were"} replaced by a later one.` : "No decision on record was reversed.",
  }[ask];
  return (
    <View what="Decisions" read={read} says={says} more={{ href: "/decisions", label: "All decisions" }}>
      {found.slice(0, MOST).map((d) => <DecisionAnswer key={d.id} decision={d} graph={graph} />)}
      {proofs.slice(0, MOST).map((e) => <Proof key={e.id} edge={e} />)}
    </View>
  );
}

function DecisionAnswer({ decision: d, graph }: { decision: Decision; graph: GraphView | null }) {
  const proofs = proofsOf(graph, d.title);
  return (
    <article className="rounded-(--radius-card) border border-border bg-surface-raised p-4 text-sm">
      <Link href={`/decisions#${d.id}`} className={link}>{d.title}</Link>
      <p className="mt-1 text-xs"><Badge tone={DECISION_STATUS_TONE[d.status]}>{DECISION_STATUS_LABEL[d.status]}</Badge></p>
      {d.rationale && <RecordText className="mt-3">{d.rationale}</RecordText>}
      {d.stances.length > 0 && (
        <ul className="mt-4 space-y-4 border-t border-border pt-4">
          {d.stances.map((s) => {
            const who = <><span className="font-medium text-foreground">{s.person_name}</span>, {STANCE_LABEL[s.stance].toLowerCase()}</>;
            return (
              <li key={s.id} className="flex gap-3">
                <Monogram name={s.person_name} />
                {s.comment ? <Passage verified={isProved(proofs, s.comment)} quote={s.comment} source={who} className="min-w-0" /> : <p className="self-center text-xs text-muted-foreground">{who}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
