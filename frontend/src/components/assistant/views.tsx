"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ReplacedNote } from "@/components/replaced-note";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit, useMayReport, useSession } from "@/components/session-gate";
import { DecisionBadge } from "@/components/decision-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { asApiError } from "@/components/ui/load-failed";
import { DocumentLink } from "@/components/ui/document-link";
import { CornerDownRight } from "lucide-react";
import { Monogram } from "@/components/ui/monogram";
import { LinesAround, SourceLine } from "@/components/source-text";
import { Unrecorded, countLeftOut } from "@/components/unrecorded";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { CopyReminder } from "@/components/copy-reminder";
import { boardMembersApi, nameOf } from "@/lib/board-members";
import { formatDayFull, formatTime, startOfDay } from "@/lib/calendar";
import { matching, ME, topicOf, type ViewId } from "@/lib/commands";
import { COMMITMENT_TRANSITIONS, COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE, commitmentState, commitmentsApi, isOverdue, todayLocal, type CommitmentBrief, type CommitmentProgress } from "@/lib/commitments";
import { awaitsOutcome, calledOn, decisionsApi, stanceLabel, type Decision, type DecisionOutcome } from "@/lib/decisions";
import { documentsApi } from "@/lib/documents";
import { SaveFailed } from "@/components/ui/save-failed";
import { loadFailedText } from "@/lib/error-text";
import { factsApi } from "@/lib/facts";
import { graphApi, joinAliases, nodeTypeLabel, proofsOf, replacedBy, unrecorded, saidBy, sidesOn, sentence, type GraphView } from "@/lib/graph";
import type { ApiError } from "@/lib/http";
import { isPast, meetingsApi, scheduledOnly, type Meeting } from "@/lib/meetings";
import { nextMeetingToPrepare } from "@/lib/prep";
import { nextQuestions } from "@/lib/next-questions";
import { progressFields, settleFields } from "@/lib/record-fields";
import { announceSaved, useSaved } from "@/lib/saved";
import { cn, formatDate, formatDay } from "@/lib/utils";
import { DecideFact } from "@/app/facts/decide-fact";
import { SameName } from "@/app/facts/same-name";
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

const readCommitments = () => Promise.all([commitmentsApi.brief({ open_only: true }), boardMembersApi.list({ active: "all" })]);

function Commitments({ about: done, lateOnly = false, owner: whose }: { about?: string; lateOnly?: boolean; /** Only what this person took on. */ owner?: string }) {
  const read = useLive(readCommitments);
  const canEdit = useCanEdit();
  const [updating, setUpdating] = useState<CommitmentBrief | null>(null);
  const [everyone, members] = read.data ?? [[], []];
  const mayReport = useMayReport(members);
  const me = useSession()?.context.principal_id;
  const mine = whose === ME;
  const called = (whole: boolean) => members.filter(({ full_name }) => (whole ? [full_name.toLowerCase()] : full_name.toLowerCase().split(" ")).includes(whose?.toLowerCase() ?? ""));
  // The whole name is that person. A first name can be two people's.
  const people = mine ? members.filter((m) => me && m.principal_id === me) : called(true).length > 0 ? called(true) : called(false);
  const unfinished = mine || people.length > 0 ? everyone.filter((c) => people.some((m) => m.id === c.owner_board_member_id)) : everyone;
  // Asked for what is late, and something is: only that.
  const isLate = unfinished.filter((c) => isOverdue(c, todayLocal()));
  const all = lateOnly && isLate.length > 0 ? isLate : unfinished;
  // "Mark the forecast as done": the one it names, or none when two fit as well.
  const named = done ? matching(done, all.map((c) => ({ c, title: c.title, words: `${c.title} ${nameOf(c.owner_board_member_id, members) ?? ""}` }))) : [];
  const meant = named.length === 1 ? named[0].c : null;
  const mayFinish = meant !== null && COMMITMENT_TRANSITIONS[meant.status].includes("completed");
  const today = todayLocal();
  const late = all.filter((c) => isOverdue(c, today)).length;
  // Soonest first, so what is late leads. No date sorts last.
  const rows = meant ? [meant] : [...all].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, MOST);
  const open = all === isLate ? `${plural(late, "commitment")} overdue.` : `${plural(all.length, "commitment")} still open${late ? `, and ${late} overdue` : ", none overdue"}.`;
  const says = mine && people.length === 0 ? "You have no seat on the board here, so no commitment can be in your name. Somebody who edits can add you under People."
    : mine ? `You have ${all.length ? plural(all.length, "commitment") : "no commitment"} still open${late ? `, ${late} overdue` : ""}.`
    : whose && people.length === 0 ? `I find nobody called ${whose} on the board. Everything still open:`
    : people.length > 0 ? `${people.length > 1 ? `More than one person is called ${whose}. ` : ""}${new Intl.ListFormat("en").format(people.map((m) => m.full_name))} ${people.length > 1 ? "together have" : "has"} ${all.length ? plural(all.length, "commitment") : "no commitment"} still open${late ? `, ${late} overdue` : ""}.`
    : all.length === 0 ? "Nothing is outstanding. Every commitment is done."
    : done === undefined ? open
    : !meant ? "I cannot tell which one you mean. Choose it here:"
    : mayFinish ? "Is it this one? Nothing changes until you save."
    : `It is ${COMMITMENT_STATUS_LABEL[meant.status].toLowerCase()}. Record that it has started, and then that it is done.`;

  return (
    <View
      what="Commitments"
      read={read}
      says={says}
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
                    {mayReport(c.owner_board_member_id) && (
                      <span className="flex flex-wrap gap-2">
                        {canEdit && overdue && owner && c.due_date && !meant && <CopyReminder title={c.title} owner={owner} due={c.due_date} restricted={c.sensitivity > 0} />}
                        <Button size="sm" variant={meant ? "primary" : "secondary"} onClick={() => setUpdating(c)} aria-label={`${mayFinish ? "Record as done" : "Record update"}: ${c.title}`}>{mayFinish ? "Record as done" : "Record update"}</Button>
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
          saveLabel="Record update"
          about={updating.title}
          record={updating.id}
          description="It is added to the trail and cannot be edited afterwards."
          fields={progressFields(updating, updating === meant && mayFinish ? "completed" : undefined, canEdit)}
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

function Decisions() {
  const read = useLive(readToSettle);
  const canEdit = useCanEdit();
  const [settling, setSettling] = useState<Decision | null>(null);
  const [[all, graph], meetings] = read.data ?? [[[], null], []];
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
              <Link href={`/decisions/${d.id}`} className={link}>{d.title}</Link>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <DecisionBadge decision={d} memory={graph} />
                {canEdit && d.status === "proposed" && <Button size="sm" variant="secondary" onClick={() => setSettling(d)} aria-label={`Record outcome: ${d.title}`}>Record outcome</Button>}
              </div>
            </li>
          ))}
        </Rows>
      )}
      {settling && (
        <RecordDialog
          title="Record the outcome"
          about={settling.title}
          record={settling.id}
          saveLabel="Record outcome"
          description="This cannot be undone. An approved decision can only be replaced by a new one."
          fields={settleFields(meetings.find((m) => m.id === settling.meeting_id))}
          onSave={async (values) => {
            await decisionsApi.settle(settling.id, values.new_status as DecisionOutcome, settling.version, values.new_status === "approved" ? values.effective_date ?? undefined : undefined);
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

/** One at a time here. Several are approved on the page. */
/** Takes the focus once, when it appears. */
function Landing({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <p ref={ref} tabIndex={-1} className="text-sm text-muted-foreground outline-none">{children}</p>;
}

export function Facts() {
  const read = useLive(readFacts);
  const canEdit = useCanEdit();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ApiError | null>(null);
  /** What was just decided. It keeps its place until the reader asks for the next, or a second click would decide that one unread. */
  const [done, setDone] = useState<{ text: string; left: number } | null>(null);
  const total = read.data?.total ?? 0;
  const fact = done ? undefined : read.data?.facts[0];
  const name = fact && (fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source);

  async function decide(action: "approve" | "reject", reason?: string) {
    if (!fact) return;
    setBusy(true);
    setFailed(null);
    try {
      await factsApi.decide(fact.id, action, reason);
      setDone({ text: `${action === "approve" ? "Approved" : "Rejected"}: ${name}.`, left: total - 1 });
      announceSaved();
    } catch (e) {
      setFailed(asApiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function keep() {
    if (!fact) return;
    setBusy(true);
    setFailed(null);
    try {
      await factsApi.keepOnly(fact);
    } catch (e) {
      setFailed(asApiError(e));
    } finally {
      announceSaved(); // read again: this one still waits, and after a failure some of the others may be settled
      setBusy(false);
    }
  }

  return (
    <View
      what="Facts"
      read={read}
      says={done?.text ?? (total === 0 ? (read.data?.withheld ? "Nothing you can read is waiting." : "No facts are waiting for approval.") : `${plural(total, "fact")} waiting. ${total === 1 ? "Here it is" : "Here is the first"}.`)}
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
          {fact.line && <SourceLine line={fact.line} words={fact.source} className="mt-3" />}
          {(fact.quote || fact.in_text) && <LinesAround key={fact.id} documentId={fact.document_id} words={fact.quote ?? fact.source} />}
          <SameName fact={fact} busy={busy} onKeep={canEdit ? keep : undefined} />
          {canEdit && (
            <div className="mt-4"><DecideFact key={fact.id} name={name!} busy={busy} disabled={busy} onDecide={decide} /></div>
          )}
        </div>
      )}
      {/* The button that was pressed has gone. The keyboard goes on from what replaced it. */}
      {done && (done.left > 0
        ? <Button size="sm" variant="secondary" autoFocus onClick={() => setDone(null)}>Show the next fact, {done.left} waiting</Button>
        : <Landing>Nothing else is waiting.</Landing>)}
      {failed && <p role="alert" className="text-sm text-danger-emphasis"><SaveFailed error={failed} what="recorded" /></p>}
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
  const [late, proposed, facts, { next }, meetings] = await Promise.all([
    // Who only reads can chase nobody: what is late there is their own work.
    canEdit ? commitmentsApi.page({ limit: 1, today: todayLocal(), overdue_only: true }).then((p) => p.total)
      : commitmentsApi.mine(todayLocal()).then((m) => m.items.filter((c) => c.reasons.includes("overdue")).length),
    canEdit ? decisionsApi.brief({ status: "proposed" }) : [], canEdit ? factsApi.list() : null, readNext(), meetingsApi.list(),
  ]);
  return {
    late,
    waiting: proposed.filter((d) => awaitsOutcome(d, meetings)).length,
    facts: facts?.total ?? 0,
    unclosed: canEdit ? meetings.filter(isPast) : [],
    next,
  };
};

function Needs({ say }: { say: (text: string) => void }) {
  const canEdit = useCanEdit();
  const read = useLive(useCallback(() => readNeeds(canEdit), [canEdit]));
  const n = read.data;
  const rows = n ? [
    n.late && (canEdit ? { text: `${plural(n.late, "commitment")} overdue`, ask: "Show overdue commitments", go: "Chase" }
      : { text: `${plural(n.late, "commitment")} of yours overdue`, ask: "What am I on the hook for?", go: "See" }),
    n.waiting && { text: `${plural(n.waiting, "decision")} waiting for an outcome`, ask: "Show decisions", go: "Settle" },
    n.facts && { text: `${plural(n.facts, "fact")} to approve`, ask: "Approve facts", go: "Review" },
    n.next && { text: `${n.next.title}, ${formatDate(n.next.scheduled_start)}`, ask: "Show the next meeting", go: canEdit ? "Prepare" : "See" },
  ].filter((r) => !!r) : [];
  const unclosed = n?.unclosed ?? [];
  return (
    <View what="What needs you" read={read} says={rows.length + unclosed.length === 0 ? "Nothing is waiting for you." : canEdit || n?.late ? "This is waiting for you:" : "This is coming up:"}>
      {rows.length + unclosed.length > 0 && (
        <Rows>
          {rows.map((r) => (
            <li key={r.ask} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span className="min-w-0 break-words text-foreground">{r.text}</span>
              <Button size="sm" variant="secondary" onClick={() => say(r.ask)} aria-label={`${r.go}: ${r.text}`}>{r.go}</Button>
            </li>
          ))}
          {unclosed.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span className="min-w-0 break-words text-foreground">{m.title} is over and was never closed</span>
              <Link href={`/meetings/${m.id}`} aria-label={`Close: ${m.title}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>Close</Link>
            </li>
          ))}
        </Rows>
      )}
    </View>
  );
}

const HELP = ["What needs me?", "What has the board decided?", "Show overdue commitments", "Approve facts", "Add a commitment to send the forecast", "New meeting", "Open Board packs"];

function Help({ say }: { say: (text: string) => void }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-foreground">Meridian keeps what your board decided, who stood where and who owes what, with the words that prove it.</p>
      <p className="text-foreground">Ask anything about your board’s record, or say what to do. For example:</p>
      <ul className="space-y-1">
        {HELP.map((h) => <li key={h}><button type="button" onClick={() => say(h)} className={cn(textLink, "text-left")}>{h}</button></li>)}
      </ul>
    </div>
  );
}

/** Live lists from the record, with their actions. No AI writes any of this. */
export function AssistantView({ view, about, say }: { view: ViewId; about?: string; say: (text: string) => void }) {
  if (view === "commitments") return <Commitments about={about} />;
  if (view === "owes") return <Commitments owner={about} />;
  if (view === "late") return <Commitments lateOnly />;
  if (view === "decisions") return <Decisions />;
  if (view === "facts") return <Facts />;
  if (view === "meeting") return <NextMeeting />;
  if (view === "needs") return <Needs say={say} />;
  if (view === "decided" || view === "opposed" || view === "reversed") return <FromTheRecord ask={view} />;
  if (view === "run") return <Run about={about ?? ""} />;
  if (view === "met") return <Met about={about ?? ""} />;
  if (view === "outcome") return <Outcome about={about ?? ""} />;
  return <Help say={say} />;
}

/** Three ways on from the newest reply, as buttons: each says itself. */
export function NextQuestions({ asked, say }: { asked: string[]; say: (text: string) => void }) {
  const canEdit = useCanEdit();
  const { data, error } = useLive(readDecided);
  if (!data && !error) return null;
  const [decisions, graph] = data ?? [[], null];
  return (
    <ul aria-label="Ask next" aria-live="off" className="-mx-2 space-y-0.5 border-t border-border pt-3">
      {nextQuestions(asked, decisions, (title) => replacedBy(graph, title)?.sourceLabel, canEdit).map((q) => (
        <li key={q}>
          <button
            type="button"
            onClick={() => say(q)}
            className="flex min-h-8 w-full items-start gap-2 rounded-(--radius-control) px-2 py-1 text-left text-sm text-accent-emphasis transition-colors duration-(--duration-hover) hover:bg-accent-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus max-sm:min-h-10 max-sm:items-center"
          >
            <CornerDownRight className="mt-0.5 size-4 shrink-0 max-sm:mt-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 break-words">{q}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const orNone = <T,>(read: Promise<T[]>) => read.catch((): T[] => []);

/** One list failing must not hide what the others hold. */
const readAll = async () => {
  const [graph, decisions, commitments, meetings, documents, members] = await Promise.all([
    graphApi.get().then(joinAliases).catch(() => null), orNone(decisionsApi.list()), orNone(commitmentsApi.list()), orNone(meetingsApi.list()), orNone(documentsApi.list()), orNone(boardMembersApi.list({ active: "all" })),
  ]);
  return {
    graph,
    meetings,
    people: [...new Set([...members.map((m) => m.full_name), ...(graph?.nodes ?? []).filter((n) => n.type === "Person").map((n) => n.label)])],
    decisions: decisions.map((d) => ({ d, title: d.title, words: `${d.title} ${d.rationale ?? ""} ${d.requested_approval ?? ""} ${d.topic ?? ""}` })),
    // A merged name is a person's choice, not something the board said, and a quote that is only a name says nothing.
    proofs: (graph?.edges ?? []).filter((e) => e.quote.split(" ").length > 3 && e.relation !== "ALIAS_OF" && e.relation !== "ABOUT").map((edge) => ({ edge, words: `${sentence(edge.sourceLabel, edge.relation, edge.targetLabel)} ${edge.quote}` })),
    records: [
      ...commitments.map((c) => ({ id: c.id, few: false, kind: "Commitment", title: c.title, href: `/commitments#${c.id}`, words: `${c.title} ${c.detail ?? ""}` })),
      ...meetings.map((m) => ({ id: m.id, few: false, kind: "Meeting", title: m.title, href: `/meetings/${m.id}`, words: m.title })),
      ...documents.map((d) => ({ id: d.id, few: d.sensitivity >= 3, kind: "Document", title: d.title, href: `/documents/${d.id}`, words: d.title })),
    ],
  };
};

/**
 * What the record itself says in the words of the question: the decision with its reason and who stood
 * where, then approved facts with their proof, then the rest. Found by matching words, not by the AI,
 * and it says so. It is here at once, and it is all there is when the AI is down.
 */
export function Matches({ question: asked, after, title = "Here is what is on record:", down }: { question: string; /** What was asked before it, where it leans on that. */ after?: string; title?: string; /** Said after what matches, with the way to ask again. Absent while an answer may still come. */ down?: ReactNode }) {
  const { data } = useLive(readAll);
  if (!data) return down;
  // "What did Marcus say about pricing" wants Marcus, and nobody else.
  const question = after ? `${after} ${asked}` : asked;
  const said = (after && /\b(?:he|she|him)\b/i.test(asked) ? question : asked).toLowerCase();
  const person = data.people.find((name) => name.toLowerCase().split(" ").some((part) => part.length > 2 && new RegExp(`\\b${RegExp.escape?.(part) ?? part.replace(/[^\p{L}\p{N}]/gu, ".")}\\b`, "u").test(said)));
  const speaker = data.graph?.nodes.find((n) => n.type === "Person" && n.label === person);
  if (speaker) {
    const own = data.proofs.filter(({ edge }) => edge.source === speaker.id);
    const best = matching(question.replace(new RegExp(speaker.label.split(" ").join("|"), "giu"), " "), own, 4);
    // Everything somebody said answers "what did Marcus say?". It does not answer a question about something else, and
    // what few may read is never brought up unasked: a screen is often shared.
    const few = new Set(data.records.filter((r) => r.few).map((r) => r.id));
    const any = topicOf(question.replace(new RegExp(speaker.label.split(" ").join("|"), "giu"), " ")).length === 0;
    const words = best.length > 0 ? best : any ? own.filter(({ edge }) => !few.has(edge.documentId)).slice(0, 4) : [];
    if (words.length > 0) return (
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">{speaker.label}, in the documents:</p>
        {words.map(({ edge }) => <Proof key={edge.id} edge={edge} />)}
        {down}
      </div>
    );
  }
  // Named in the question by its title: that is the record it is about. Words shared with its reason are not enough.
  const against = /\b(?:oppos|object|against|disagree)/i.test(asked);
  // "Who opposed it?" wants those names, and not the people who were for it.
  const wantsNames = against && /^(?:and |but )?who\b/i.test(asked.trim());
  const titled = matching(question, data.decisions.map(({ d, title }) => ({ d, title, words: title })), 2);
  const fought = titled.filter(({ d }) => d.stances.some((s) => s.stance === "OPPOSED"));
  const meant = wantsNames && fought.length > 0 ? fought : titled;
  const decisions = meant.length > 0 ? meant : matching(question, data.decisions, 1);
  const meeting = data.meetings.find((m) => said.includes(m.title.toLowerCase()));
  if (meant.length === 0 && meeting) return <div className="space-y-5"><Met about={meeting.title} />{down}</div>;
  const why = /^(?:and |but )?why\b/i.test(asked.trim());
  const reason = why ? meant[0]?.d.rationale : null;
  // Said already under the decision it belongs to.
  const shown = new Set(decisions.flatMap(({ d }) => proofsOf(data.graph, d.title).map((e) => e.id)));
  // Highlighted words read as proof, so beside a question they do not answer they mislead.
  const topics = topicOf(question);
  const proofs = meant.length > 0 ? [] : matching(question, data.proofs.filter(({ edge }) => !shown.has(edge.id)), 3, Math.min(2, topics.length));
  // Beside a decision that answers, other records only distract.
  const records = decisions.length > 0 ? [] : matching(question, data.records, 3);
  const found = decisions.length + proofs.length + records.length > 0;
  // Somebody asked about by name, of whom the record says nothing: said, or three other people would pass for the answer.
  const [about] = meant;
  const silent = about && person && !about.d.stances.some((s) => s.person_name === person) && !sidesOn(data.graph, [about.title]).some((e) => e.sourceLabel === person);
  const who = wantsNames && about ? about.d.stances.filter((s) => s.stance === "OPPOSED") : null;
  return (
    <div className="space-y-5">
      {/* Words in common are not an answer, and are not passed off as one. */}
      {silent && <p className="text-sm font-medium text-foreground">Nothing on record says where {person} stood on “{about.title}”.</p>}
      {(found || down) && (reason || !silent) && (reason || who || title || meant.length === 0) && (
        <p className="text-sm text-foreground">
          {reason ? `The reason on record: ${reason}`
            : who ? (who.length ? `${sentence(new Intl.ListFormat("en").format(who.map(calledOn)), "OPPOSED", about.title)}.` : `Nobody is on record as opposing “${about.title}”.`)
            : meant.length > 0 ? title
            : found ? `${why ? "The record does not say why." : "The record does not answer that."} These use the same words:`
            : "No approved record uses these words."}
        </p>
      )}
      {decisions.map(({ d }) => <DecisionAnswer key={d.id} decision={who?.length ? { ...d, stances: d.stances.filter((s) => s.stance === "OPPOSED") } : against ? opponentsFirst(d) : d} opposed={against || !!reason} all={data.decisions.map((x) => x.d)} graph={data.graph} />)}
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
      {down && meant.length === 0 && <p className="text-sm text-muted-foreground">I looked only in what is approved or recorded. A <Link href="/documents" className="text-accent-emphasis">document</Link> may still say it.</p>}
      {down}
    </div>
  );
}

const readDecided = () => Promise.all([decisionsApi.list(), graphApi.get().catch(() => null)]);

const readToSettle = () => Promise.all([readDecided(), meetingsApi.list().catch(() => [])]);

const readOutcome = async () => {
  const [[decisions, graph], commitments, members] = await Promise.all([readDecided(), commitmentsApi.brief(), boardMembersApi.list({ active: "all" }).catch(() => [])]);
  return { decisions, graph, commitments, members };
};

/** "What came of it?": the work a decision set in motion, and whether it still stands. */
function Outcome({ about }: { about: string }) {
  const read = useLive(readOutcome);
  const { decisions = [], graph = null, commitments = [], members = [] } = read.data ?? {};
  const [found] = matching(about, decisions.map((d) => ({ d, title: d.title, words: d.title })), 1);
  const d = found?.d;
  const work = d ? commitments.filter((c) => c.decision_id === d.id) : [];
  const isTask = new Set(graph?.nodes.filter((n) => n.type === "ActionItem").map((n) => n.id));
  const tasks = d ? proofsOf(graph, d.title).filter((e) => isTask.has(e.source) || isTask.has(e.target)) : [];
  return (
    <View
      what="Decisions"
      read={read}
      says={!d ? "No decision you can read goes by that name." : work.length === 0 ? (tasks.length > 0 ? `No commitment was recorded for “${d.title}”, but the documents name work that came from it:` : `No commitment on record comes from “${d.title}”.`) : `${plural(work.length, "commitment")} came from “${d.title}”:`}
      more={d ? { href: `/decisions/${d.id}`, label: "Open the decision" } : { href: "/decisions", label: "All decisions" }}
    >
      {d && <ReplacedNote decision={d} all={decisions} memory={graph} />}
      {work.length > 0 && (
        <Rows>
          {work.map((c) => (
            <li key={c.id} className="p-3 text-sm">
              <Link href={`/commitments#${c.id}`} className={link}>{c.title}</Link>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <Badge tone={commitmentState(c).tone}>{commitmentState(c).label}</Badge>
                {[nameOf(c.owner_board_member_id, members), c.due_date && `due ${formatDay(c.due_date)}`].filter(Boolean).join(", ")}
              </p>
            </li>
          ))}
        </Rows>
      )}
      {tasks.map((e) => <Proof key={e.id} edge={e} />)}
    </View>
  );
}

const opponentsFirst = (d: Decision): Decision => ({ ...d, stances: [...d.stances].sort((a, b) => Number(b.stance === "OPPOSED") - Number(a.stance === "OPPOSED")) });

const readMet = async () => {
  const [[decisions, graph], meetings, commitments] = await Promise.all([readDecided(), meetingsApi.list(), orNone(commitmentsApi.brief())]);
  return { decisions, graph, meetings, commitments };
};

const shortName = (title: string) => title.toLowerCase().replace(/^(?:the |our )*(?:board )?/, "").replace(/ (?:board )?meeting$/, "").trim();
const readMeetings = () => meetingsApi.list();

/** The meeting a sentence names: by its title, or "the last" and "the next" one. */
function meetingCalled(about: string, meetings: Meeting[]): Meeting | undefined {
  const name = shortName(about);
  const when = (m: Meeting) => Date.parse(m.scheduled_start ?? m.created_at);
  return meetings.find((m) => shortName(m.title) === name)
    ?? (/^(?:last|latest|previous|most recent)$/.test(name) ? meetings.filter((m) => m.status === "completed" || (m.status !== "cancelled" && m.scheduled_start && when(m) < Date.now())).sort((a, b) => when(b) - when(a))[0]
      : /^(?:next|upcoming|coming)$/.test(name) ? nextMeetingToPrepare(meetings) ?? undefined
        : undefined);
}

/** "Close Board Meeting 14": the way to where that is done. */
function Run({ about }: { about: string }) {
  const read = useLive(readMeetings);
  const m = meetingCalled(about, read.data ?? []);
  return (
    <View what="Meetings" read={read} says={m ? `${m.title} is started, closed and changed on its own page.` : "I cannot tell which meeting you mean. Choose it on the Meetings page."} more={m ? undefined : { href: "/meetings", label: "All meetings" }}>
      {m && <Link href={`/meetings/${m.id}`} className={buttonVariants({ size: "sm" })}>Open {m.title}</Link>}
    </View>
  );
}

/** "What did we decide in Board Meeting 14?": what the board recorded, and what only its documents say. */
function Met({ about }: { about: string }) {
  const read = useLive(readMet);
  const { decisions = [], graph = null, meetings = [], commitments = [] } = read.data ?? {};
  const m = meetingCalled(about, meetings);
  const made = decisions.filter((d) => m && d.meeting_id === m.id);
  const left = unrecorded(m ? graph : null, m?.title ?? "", made.map((d) => d.title), commitments.map((c) => c.title));
  const named = countLeftOut(left);
  return (
    <View
      what="Decisions"
      read={read}
      says={!m ? "No meeting you can read goes by that name."
        : `${m.title} has ${made.length ? plural(made.length, "recorded decision") : "no recorded decision"}${named ? `, and its documents name ${named} that nobody recorded` : ""}${made.length || named ? ":" : "."}`}
      more={m ? { href: `/meetings/${m.id}`, label: "Open the meeting" } : { href: "/meetings", label: "All meetings" }}
    >
      {made.map((d) => <DecisionAnswer key={d.id} decision={d} all={decisions} graph={graph} />)}
      {m && named && <div className="rounded-(--radius-card) border border-border bg-surface-raised px-3"><Unrecorded left={left} closed={m.status === "completed" || m.status === "cancelled"} /></div>}
    </View>
  );
}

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
  // Two people can be against the same one.
  const n = found.length + new Set(proofs.map((e) => e.targetLabel)).size;
  const against = new Intl.ListFormat("en").format(found[0]?.stances.filter((s) => s.stance === "OPPOSED").map((s) => calledOn(s)) ?? []);
  const says = {
    decided: n ? `The board has passed ${plural(n, "decision")}.` : "No decision has passed yet.",
    opposed: n ? (n === 1 && against ? `${sentence(against, "OPPOSED", found[0].title)}.` : `${plural(n, "decision")} on record ${n === 1 ? "was" : "were"} opposed.`) : "Nobody is on record as opposing a decision.",
    reversed: n ? `${plural(n, "decision")} on record ${n === 1 ? "was" : "were"} replaced by a later one.` : "No decision on record was reversed.",
  }[ask];
  return (
    <View what="Decisions" read={read} says={says} more={{ href: "/decisions", label: "All decisions" }}>
      {found.slice(0, MOST).map((d) => <DecisionAnswer key={d.id} decision={ask === "opposed" ? opponentsFirst(d) : d} all={all} graph={graph} opposed={ask === "opposed"} />)}
      {proofs.slice(0, MOST).map((e) => <Proof key={e.id} edge={e} />)}
    </View>
  );
}

function DecisionAnswer({ decision: d, all, graph, opposed = false }: { decision: Decision; all: Decision[]; graph: GraphView | null; /** Who stood against it is the answer, so it comes before the reason for it. */ opposed?: boolean }) {
  const proofs = proofsOf(graph, d.title);
  return (
    <article className="rounded-(--radius-card) border border-border bg-surface-raised p-4 text-sm">
      <Link href={`/decisions/${d.id}`} className={link}>{d.title}</Link>
      <p className="mt-1 text-xs"><DecisionBadge decision={d} memory={graph} /></p>
      <ReplacedNote decision={d} all={all} memory={graph} />
      {d.rationale && !opposed && <RecordText className="mt-3">{d.rationale}</RecordText>}
      {d.stances.length > 0 && (
        <ul className="mt-4 space-y-4 border-t border-border pt-4">
          {d.stances.map((s) => {
            const { words, proof } = saidBy(proofs, s);
            const who = <><span className="font-medium text-foreground">{calledOn(s)}</span>, {stanceLabel(s.stance, d.title).toLowerCase()}{proof && <>. <DocumentLink id={proof.documentId} at={proof.id}>See the source</DocumentLink></>}</>;
            return (
              <li key={s.id} className="flex gap-3">
                <Monogram name={s.person_name} />
                {words ? <Passage verified={proof !== undefined} quote={words} source={who} className="min-w-0" /> : <p className="self-center text-xs text-muted-foreground">{who}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
