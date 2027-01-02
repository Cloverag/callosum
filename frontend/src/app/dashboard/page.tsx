"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { packsApi, type BoardPack } from "@/lib/packs";
import {
  isPast,
  meetingsApi,
  type Meeting,
  scheduledOnly,
} from "@/lib/meetings";
import { apiClient, type EntityConflict } from "@/lib/api";
import { sentence, unrecorded } from "@/lib/graph";
import { useMemory } from "@/lib/use-memory";
import { insightsApi, type DashboardInsights } from "@/lib/insights";
import { commitmentsApi, todayLocal, type CommitmentPage, type MyCommitment } from "@/lib/commitments";
import { boardMembersApi, nameOf, type BoardMember } from "@/lib/board-members";
import { factsApi, type FactQueue } from "@/lib/facts";
import { peopleApi } from "@/lib/people";
import { useCanEdit, useSession } from "@/components/session-gate";
import { awaitsOutcome, DECISION_LOCKED_MEETING_STATUSES, decisionsApi, type Decision, type DecisionBrief, type WithoutWork } from "@/lib/decisions";
import { useSaved } from "@/lib/saved";
import { addDays, formatDayFull, startOfDay } from "@/lib/calendar";
import type { MemoLine } from "@/components/memo";
import { AskHero } from "./ask-hero";
import { BoardTimeline, relativeDay } from "./board-timeline";
import { NeedsYou, type ActionCounts, type FirstOf } from "./needs-you";
import { OwnWords } from "./own-words";
import { SeatNotice, useMySeat } from "@/components/seat-notice";
import { resolutionsApi, type Resolution } from "@/lib/resolutions";
import { YourWork } from "./your-work";

type Source = "Your votes" | "Commitments" | "Meetings" | "Decisions" | "Work for decisions" | "Your commitments" | "Facts to approve" | "Access requests" | "Duplicate names" | "Memory";

/** A cancelled or finished meeting is not one to get ready for. */
const isAhead = (m: Meeting) => m.status !== "cancelled" && m.status !== "completed";

type Pack = Pick<BoardPack, "id" | "meeting_id" | "status"> & { items?: unknown[] };
/** The published pack of a meeting, if this reader may open anything in it. */
const packOf = (packs: Pack[] | null | undefined, meeting: string) =>
  packs?.find((p) => p.meeting_id === meeting && p.status === "published" && p.items?.length !== 0)?.id;

export default function DashboardPage() {
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Source, ApiError>>>({});
  const [conflicts, setConflicts] = useState<EntityConflict[] | null>(null);
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [decisions, setDecisions] = useState<DecisionBrief[] | null>(null);
  const [bare, setBare] = useState<WithoutWork | null>(null);
  const [mine, setMine] = useState<MyCommitment[]>([]);
  const [queue, setQueue] = useState<FactQueue | null>(null);
  const facts = queue?.total ?? null;
  const [requests, setRequests] = useState<number | null>(null);

  /** What waits for this director's own say: a vote, or a position on a decision. */
  /** Only what is still open. */
  const [asked, setAsked] = useState<{ decisions: Decision[]; resolutions: Resolution[] } | null>(null);

  /** How many are overdue, and the one that has waited longest. */
  const [late, setLate] = useState<CommitmentPage | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const seat = useMySeat(members);
  const overdue = late?.total ?? null;
  const canEdit = useCanEdit();
  const memory = useMemory();
  const role = useSession()?.context.role;
  const seesAccess = role === "founder" || role === "admin";

  const load = useCallback(() => {
    const failed = (source: Source) => (e: unknown) =>
      setErrors((prev) => ({ ...prev, [source]: asApiError(e) }));
    meetingsApi.list().then(setMeetings).catch(failed("Meetings"));
    commitmentsApi.page({ limit: 1, today: todayLocal(), overdue_only: true }).then(setLate).catch(failed("Commitments"));
    boardMembersApi.list({ active: "all" }).then(setMembers).catch(role === "director" ? failed("Your votes") : () => {}); // an owner without a name is left out, not made up
    decisionsApi.brief().then(setDecisions).catch(failed("Decisions"));
    // Routed into `errors` like the meetings load, not into an empty array.
    // This call returned 500 for four days while the page showed "2 name conflicts
    // awaiting your review" from a client-side fallback — the daily brief and the
    // Needs You count were both reading invented rows. A count the page cannot
    // stand behind must not appear at all.
    apiClient.getPendingConflicts().then(setConflicts).catch(failed("Duplicate names"));
    insightsApi.get().then(setInsights).catch(failed("Memory"));
    commitmentsApi.mine(todayLocal()).then((got) => setMine(got.items)).catch(failed("Your commitments"));
    if (role === "director") Promise.all([decisionsApi.page({ status: ["proposed"], limit: 500 }), resolutionsApi.list({ status: "draft" })]).then(([d, r]) => setAsked({ decisions: d.items, resolutions: r })).catch(failed("Your votes"));
    if (canEdit) decisionsApi.withoutWork().then(setBare).catch(failed("Work for decisions"));
    if (canEdit) factsApi.list().then(setQueue).catch(failed("Facts to approve"));
    if (seesAccess) peopleApi.requests().then((list) => setRequests(list.length)).catch(failed("Access requests"));
  }, [canEdit, seesAccess, role]);
  useEffect(load, [load]);
  useSaved(useCallback(() => {
    setErrors({}); // one that could not be read may be read now
    load();
  }, [load]));

  const upcoming = useMemo(() => {
    const now = startOfDay(new Date());
    // Unscheduled meetings have no date to compare, so they are not 'upcoming'.
    return scheduledOnly(meetings ?? []).filter((m) => new Date(m.scheduled_start) >= now && isAhead(m));
  }, [meetings]);

  const toPrepare = useMemo(() => upcoming.filter((m) => m.status === "draft" || m.status === "scheduled"), [upcoming]);

  /** The next meeting, once it is near: everything else is there to be ready for it. */
  const near = useMemo(() => {
    const [next] = [...upcoming].sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
    return next && new Date(next.scheduled_start) < addDays(startOfDay(new Date()), 15) ? next : undefined;
  }, [upcoming]);
  // The most urgent thing there is, a week before a board meets. Unknown counts as no news.
  const [packed, setPacked] = useState<Pack[] | null | undefined>(undefined); // null: could not be read
  const nearId = near?.id;
  useEffect(() => {
    let live = true;
    // Only a reader needs to know what is in them.
    (canEdit ? packsApi.brief() : packsApi.list()).then((all) => live && setPacked(all), () => live && setPacked(null));
    return () => {
      live = false;
    };
  }, [canEdit]);
  const packMissing = canEdit && nearId !== undefined && !!packed && !packed.some((p) => p.meeting_id === nearId);

  const mySay = useMemo(() => {
    if (role !== "director" || !seat || !asked || !meetings || !decisions) return null;
    const open = (meetingId?: string) => meetings.some((m) => m.id === meetingId && !DECISION_LOCKED_MEETING_STATUSES.has(m.status));
    return {
      positions: asked.decisions.filter((d) => open(d.meeting_id) && !d.stances.some((s) => s.board_member_id === seat.id)),
      votes: seat.voting !== "voting" ? [] : asked.resolutions.filter((r) => !r.votes.some((v) => v.board_member_id === seat.id) && open(decisions.find((d) => d.id === r.decision_id)?.meeting_id)),
    };
  }, [role, seat, asked, meetings, decisions]);

  const counts: ActionCounts | null = useMemo(() => {
    // Not gated on `insights`: a graph outage must not hide the work that is waiting.
    // One list that fails takes only its own row with it.
    if ((!meetings && !errors.Meetings) || (!conflicts && !errors["Duplicate names"])) return null;
    const asksMe = role === "director" && (members === null || seat); // whether they have a seat is not known yet
    if (!canEdit && packed === undefined) return null;
    if (asksMe && !mySay && !errors["Your votes"] && !errors.Decisions && !errors.Meetings) return null; // or "All clear" would be said before it is known
    return {
      votes: asksMe && (!seat || seat.voting === "voting") ? (mySay?.votes.length ?? null) : undefined,
      positions: asksMe ? (mySay?.positions.length ?? null) : undefined,
      // Only an editor can chase, record an outcome or settle a name. A reader's own late work is listed above.
      overdue: canEdit ? overdue : undefined,
      decisions: canEdit ? (decisions?.filter((d) => awaitsOutcome(d, meetings ?? [])).length ?? null) : undefined,
      work: canEdit ? (bare?.items.length ?? null) : undefined,
      facts: canEdit ? facts : undefined,
      requests: seesAccess ? requests : undefined,
      conflicts: canEdit ? (conflicts?.length ?? null) : undefined,
      // A reader has something to do only once a pack is out.
      meetings: meetings && (canEdit ? toPrepare.length : packed ? toPrepare.filter((m) => packOf(packed, m.id)).length : null),
      unclosed: canEdit ? (meetings?.filter(isPast).length ?? null) : undefined,
    };
  }, [meetings, conflicts, overdue, decisions, bare, toPrepare, packed, facts, requests, canEdit, seesAccess, errors, mySay, role, seat, members]);

  /** What a new company has not done yet. Only what is known to be missing: a list that failed is not an empty one. */
  const steps = useMemo(() => !canEdit ? [] : [
    ...(insights?.memory.entities === 0 && facts === 0 ? [{ href: "/documents", label: "Add a document", why: "Last quarter’s notes are a good first one. What is in them can be found, with the words that prove it." }] : []),
    ...(members?.length === 0 ? [{ href: "/people", label: "Add your board", why: "Yourself too, if you owe the board work. Only people on this list can own it or vote." }] : []),
    ...(meetings?.length === 0 ? [{ href: "/calendar", label: "Plan your next meeting", why: "Its agenda, pack, notes and decisions are kept together." }] : []),
  ], [canEdit, insights, facts, members, meetings]);

  /** What each count holds, by name. A number says how much; this says what. */
  const first: FirstOf = useMemo(() => {
    const more = (n: number) => (n > 1 ? `, and ${n - 1} more` : "");
    const work = late?.items[0];
    const owner = work && nameOf(work.owner_board_member_id, members ?? []);
    const days = work && Math.round((Date.parse(todayLocal()) - Date.parse(work.due_date!)) / 86_400_000);
    // Not late yet: the board settles it when it meets.
    const meetingLater = (d: DecisionBrief) => {
      const m = upcoming.find(({ id }) => id === d.meeting_id);
      return m ? `, at ${m.title}` : "";
    };
    const waiting = decisions?.filter((d) => awaitsOutcome(d, meetings ?? [])) ?? [];
    const fact = queue?.facts[0];
    const [pair] = conflicts ?? [];
    const past = (meetings ?? []).filter(isPast);
    const forgotten = past[0] && decisions ? unrecorded(memory ?? null, past[0].title, decisions.map((d) => d.title), []).decisions.length : 0;
    /** A reader goes straight to what they came to read. */
    const packToRead = (id: string) => (!canEdit && packOf(packed, id) ? `/packs#${packOf(packed, id)}` : undefined);
    const next = canEdit ? toPrepare : toPrepare.filter((m) => packOf(packed, m.id));
    return {
      ...(mySay?.votes[0] && { votes: { what: mySay.votes[0].title + more(mySay.votes.length), href: `/resolutions#${mySay.votes[0].id}` } }),
      ...(mySay?.positions[0] && { positions: { what: mySay.positions[0].title + more(mySay.positions.length), href: `/decisions/${mySay.positions[0].id}` } }),
      ...(work && { overdue: { what: `${work.title}${owner ? `, ${owner}` : ""}, ${days} ${days === 1 ? "day" : "days"} late${more(late!.total)}`, href: `/commitments#${work.id}` } }),
      ...(waiting[0] && { decisions: { what: waiting[0].title + (waiting.length === 1 ? meetingLater(waiting[0]) : more(waiting.length)), href: `/decisions/${waiting[0].id}` } }),
      ...(bare?.items.length && {
        work: {
          // What is hidden from this reader is said, not counted.
          what: [bare.items.length > 3 && `${bare.items.length - 3} more below these`, bare.withheld && `${bare.withheld} more above your clearance`].filter(Boolean).join(", "),
          href: "/decisions?status=approved",
          each: [
            ...bare.items.slice(0, 3).map((d) => ({ what: d.title, href: `/decisions/${d.id}` })),
            ...(bare.items.length > 3 ? [{ what: "See all passed decisions", href: "/decisions?status=approved" }] : []),
          ],
        },
      }),
      ...(fact && { facts: { what: (fact.target ? sentence(fact.source, fact.type, fact.target) : fact.source) + more(queue!.total), href: "/facts" } }),
      ...(pair && { conflicts: { what: `${pair.name_a} and ${pair.name_b}${more(conflicts!.length)}`, href: "/entity-conflicts" } }),
      ...(next[0] && { meetings: { what: `${next[0].title}, ${relativeDay(new Date(next[0].scheduled_start)).toLowerCase()}${packMissing ? ", no board pack yet" : packToRead(next[0].id) ? ", its board pack is ready to read" : ""}${more(next.length)}`, href: packToRead(next[0].id) ?? (canEdit ? `/prepare?meeting=${next[0].id}` : `/meetings/${next[0].id}`) } }),
      ...(past[0] && { unclosed: { what: `${past[0].title}${forgotten ? `, ${forgotten} ${forgotten === 1 ? "decision" : "decisions"} in its documents not recorded` : ""}${more(past.length)}`, href: `/meetings/${past[0].id}` } }),
    };
  }, [late, members, decisions, bare, queue, conflicts, upcoming, toPrepare, meetings, packMissing, memory, mySay, packed, canEdit]);

  /**
   * The orientation line, assembled here rather than stored as prose.
   *
   * Every number is counted from the records the cards render, so the brief cannot
   * contradict the page beneath it. Clauses with nothing to report are dropped.
   */
  const brief: { lead: string; rest?: string } | null = useMemo(() => {
    if ((!meetings && !errors.Meetings) || (!conflicts && !errors["Duplicate names"]) || (overdue === null && !errors.Commitments)) return null;
    const clauses: string[] = [];
    if (packMissing) clauses.push("No board pack yet");
    if (canEdit && overdue) clauses.push(`${overdue} overdue commitment${overdue === 1 ? "" : "s"}`);
    if (facts) clauses.push(`${facts} fact${facts === 1 ? "" : "s"} to approve`);
    if (mySay?.votes.length) clauses.push(`${mySay.votes.length} vote${mySay.votes.length === 1 ? "" : "s"} waiting for you`);
    if (mySay?.positions.length) clauses.push(`${mySay.positions.length} decision${mySay.positions.length === 1 ? "" : "s"} without your position`);
    if (canEdit && conflicts?.length) {
      clauses.push(`${conflicts.length} duplicate name${conflicts.length === 1 ? "" : "s"} to settle`);
    }
    const waiting = clauses.length ? new Intl.ListFormat("en").format(clauses) : !canEdit || overdue === null ? undefined : "Nothing is overdue";

    if (near) {
      const when = relativeDay(new Date(near.scheduled_start)).toLowerCase();
      return { lead: `${near.title} is ${when}`, rest: waiting && `${waiting}.` };
    }
    if (!meetings) return { lead: waiting ?? "Today" };
    if (steps.length === 3 && !clauses.length) return { lead: "Your board’s record starts here", rest: "Three things to begin with, in any order." };
    return { lead: waiting ?? "No meeting in the next two weeks", rest: waiting && "No meeting in the next two weeks." };
  }, [meetings, conflicts, overdue, facts, near, packMissing, errors, steps, canEdit, mySay]);

  // A held meeting with no recorded decision, whose documents name some.
  const untold = decisions && Object.entries(insights?.decidedIn ?? {}).find(([title]) => {
    const m = meetings?.find((x) => x.title === title);
    return m && !decisions.some((d) => d.meeting_id === m.id);
  });

  /** What Memo says when pressed: the same work, one thing at a time. */
  const lines: MemoLine[] = [
    ...(packMissing ? [{ text: `${near!.title} has no board pack yet. Shall we start it?`, ask: "Prepare for the next meeting" }] : []),
    ...(untold ? [{ text: `${untold[0]} made ${untold[1].count} ${untold[1].count === 1 ? "decision" : "decisions"} that nobody has recorded. I read it in the transcript.`, ask: `What did we decide in ${untold[0]}?` }] : []),
    ...(canEdit && first.overdue ? [{ text: `${first.overdue.what}. I can write the reminder.`, ask: "Show overdue commitments" }] : []),
    ...(first.facts ? [{ text: `${facts} ${facts === 1 ? "fact needs" : "facts need"} your yes before I may remember ${facts === 1 ? "it" : "them"}.`, ask: "Approve facts" }] : []),
    ...(canEdit && first.decisions ? [{ text: `Still waiting for an outcome: ${first.decisions.what}.`, ask: "What needs me?" }] : []),
    { text: "I am Memo. I never forget a decision, or who opposed it.", ask: "Who opposed a decision?" },
  ];

  const firstError = Object.values(errors)[0];

  return (
    <div className="page @container">
      <p role="status" className="sr-only">{counts === null && !firstError ? "Loading what needs you…" : ""}</p>
      <AskHero brief={brief} date={formatDayFull(new Date())} lines={lines} />

      {/* Said once, by name. What needs the missing data is left out, not left loading. */}
      {firstError && (
        <div className="mt-6">
          <LoadFailed what={new Intl.ListFormat("en").format(Object.keys(errors))} error={firstError} />
        </div>
      )}

      <SeatNotice members={members} />
      <YourWork items={mine} />

      {/* What to do on the left, what is proved on the right. */}
      <div className="rise-in mt-6 grid gap-6 *:only:col-span-full @4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <NeedsYou counts={counts} first={first} more={mine.length > 0} steps={steps} />
        {!errors["Memory"] && <OwnWords facts={insights?.approvedFacts ?? null} names={insights?.memory.entities} />}
      </div>

      {!errors.Meetings && (
        <div className="rise-in mt-6" style={{ "--rise-index": 1 } as CSSProperties}>
          <BoardTimeline meetings={meetings} decisions={decisions} inMemory={insights?.decidedIn} replaced={insights?.replaced} />
        </div>
      )}
    </div>
  );
}
