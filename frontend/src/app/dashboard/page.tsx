"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { packsApi } from "@/lib/packs";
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
import { awaitsOutcome, decisionsApi, type DecisionBrief, type WithoutWork } from "@/lib/decisions";
import { useSaved } from "@/lib/saved";
import { addDays, formatDayFull, startOfDay } from "@/lib/calendar";
import type { MemoLine } from "@/components/memo";
import { AskHero } from "./ask-hero";
import { BoardTimeline, relativeDay } from "./board-timeline";
import { NeedsYou, type ActionCounts, type FirstOf } from "./needs-you";
import { OwnWords } from "./own-words";
import { YourWork } from "./your-work";

type Source = "Commitments" | "Meetings" | "Decisions" | "Work for decisions" | "Your commitments" | "Facts to approve" | "Access requests" | "Duplicate names" | "Memory";

/** A cancelled or finished meeting is not one to get ready for. */
const isAhead = (m: Meeting) => m.status !== "cancelled" && m.status !== "completed";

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

  /** How many are overdue, and the one that has waited longest. */
  const [late, setLate] = useState<CommitmentPage | null>(null);
  const [members, setMembers] = useState<BoardMember[]>([]);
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
    boardMembersApi.list({ active: "all" }).then(setMembers).catch(() => {}); // an owner without a name is left out, not made up
    decisionsApi.brief().then(setDecisions).catch(failed("Decisions"));
    // Routed into `errors` like the meetings load, not into an empty array.
    // This call returned 500 for four days while the page showed "2 name conflicts
    // awaiting your review" from a client-side fallback — the daily brief and the
    // Needs You count were both reading invented rows. A count the page cannot
    // stand behind must not appear at all.
    apiClient.getPendingConflicts().then(setConflicts).catch(failed("Duplicate names"));
    insightsApi.get().then(setInsights).catch(failed("Memory"));
    commitmentsApi.mine(todayLocal()).then((got) => setMine(got.items)).catch(failed("Your commitments"));
    if (canEdit) decisionsApi.withoutWork().then(setBare).catch(failed("Work for decisions"));
    if (canEdit) factsApi.list().then(setQueue).catch(failed("Facts to approve"));
    if (seesAccess) peopleApi.requests().then((list) => setRequests(list.length)).catch(failed("Access requests"));
  }, [canEdit, seesAccess]);
  useEffect(load, [load]);
  useSaved(load);

  const upcoming = useMemo(() => {
    const now = startOfDay(new Date());
    // Unscheduled meetings have no date to compare, so they are not 'upcoming'.
    return scheduledOnly(meetings ?? []).filter((m) => new Date(m.scheduled_start) >= now && isAhead(m));
  }, [meetings]);

  /** The next meeting, once it is near: everything else is there to be ready for it. */
  const near = useMemo(() => {
    const [next] = [...upcoming].sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
    return next && new Date(next.scheduled_start) < addDays(startOfDay(new Date()), 15) ? next : undefined;
  }, [upcoming]);
  // The most urgent thing there is, a week before a board meets. Unknown counts as no news.
  const [packed, setPacked] = useState<{ id: string; any: boolean } | null>(null);
  const nearId = near?.id;
  useEffect(() => {
    if (!nearId || !canEdit) return;
    let live = true;
    packsApi.list({ meeting_id: nearId }).then((packs) => live && setPacked({ id: nearId, any: packs.length > 0 }), () => {});
    return () => {
      live = false;
    };
  }, [nearId, canEdit]);
  const packMissing = nearId !== undefined && packed?.id === nearId && !packed.any;

  const counts: ActionCounts | null = useMemo(() => {
    // Not gated on `insights`: a graph outage must not hide the work that is waiting.
    // One list that fails takes only its own row with it.
    if ((!meetings && !errors.Meetings) || (!conflicts && !errors["Duplicate names"])) return null;
    return {
      overdue,
      decisions: decisions?.filter((d) => awaitsOutcome(d, meetings ?? [])).length ?? null,
      work: canEdit ? (bare?.items.length ?? null) : undefined,
      facts: canEdit ? facts : undefined,
      requests: seesAccess ? requests : undefined,
      conflicts: conflicts?.length ?? null,
      meetings: meetings && upcoming.filter((m) => m.status === "draft" || m.status === "scheduled").length,
      unclosed: canEdit ? (meetings?.filter(isPast).length ?? null) : undefined,
    };
  }, [meetings, conflicts, overdue, decisions, bare, upcoming, facts, requests, canEdit, seesAccess, errors]);

  /** What each count holds, by name. A number says how much; this says what. */
  const first: FirstOf = useMemo(() => {
    const more = (n: number) => (n > 1 ? `, and ${n - 1} more` : "");
    const work = late?.items[0];
    const owner = work && nameOf(work.owner_board_member_id, members);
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
    const next = upcoming.filter((m) => m.status === "draft" || m.status === "scheduled");
    return {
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
      ...(next[0] && { meetings: { what: `${next[0].title}, ${relativeDay(new Date(next[0].scheduled_start)).toLowerCase()}${packMissing ? ", no board pack yet" : ""}${more(next.length)}`, href: `/prepare?meeting=${next[0].id}` } }),
      ...(past[0] && { unclosed: { what: `${past[0].title}${forgotten ? `, ${forgotten} ${forgotten === 1 ? "decision" : "decisions"} in its documents not recorded` : ""}${more(past.length)}`, href: `/meetings/${past[0].id}` } }),
    };
  }, [late, members, decisions, bare, queue, conflicts, upcoming, meetings, packMissing, memory]);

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
    if (overdue) clauses.push(`${overdue} overdue commitment${overdue === 1 ? "" : "s"}`);
    if (facts) clauses.push(`${facts} fact${facts === 1 ? "" : "s"} to approve`);
    if (conflicts?.length) {
      clauses.push(`${conflicts.length} duplicate name${conflicts.length === 1 ? "" : "s"} to settle`);
    }
    const waiting = clauses.length ? new Intl.ListFormat("en").format(clauses) : overdue === null ? undefined : "Nothing is overdue";

    if (near) {
      const when = relativeDay(new Date(near.scheduled_start)).toLowerCase();
      return { lead: `${near.title} is ${when}`, rest: waiting && `${waiting}.` };
    }
    if (!meetings) return { lead: waiting ?? "Today" };
    return { lead: waiting ?? "No meeting in the next two weeks", rest: waiting && "No meeting in the next two weeks." };
  }, [meetings, conflicts, overdue, facts, near, packMissing, errors]);

  // A held meeting with no recorded decision, whose documents name some.
  const untold = decisions && Object.entries(insights?.decidedIn ?? {}).find(([title]) => {
    const m = meetings?.find((x) => x.title === title);
    return m && !decisions.some((d) => d.meeting_id === m.id);
  });

  /** What Memo says when pressed: the same work, one thing at a time. */
  const lines: MemoLine[] = [
    ...(packMissing ? [{ text: `${near!.title} has no board pack yet. Shall we start it?`, ask: "Prepare for the next meeting" }] : []),
    ...(untold ? [{ text: `${untold[0]} made ${untold[1].count} ${untold[1].count === 1 ? "decision" : "decisions"} that nobody has recorded. I read it in the transcript.`, ask: `What did we decide in ${untold[0]}?` }] : []),
    ...(first.overdue ? [{ text: `${first.overdue.what}. I can write the reminder.`, ask: "Show overdue commitments" }] : []),
    ...(first.facts ? [{ text: `${facts} ${facts === 1 ? "fact needs" : "facts need"} your yes before I may remember ${facts === 1 ? "it" : "them"}.`, ask: "Approve facts" }] : []),
    ...(first.decisions ? [{ text: `Still waiting for an outcome: ${first.decisions.what}.`, ask: "What needs me?" }] : []),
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

      <YourWork items={mine} />

      {/* What to do on the left, what is proved on the right. */}
      <div className="rise-in mt-6 grid gap-6 *:only:col-span-full @4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <NeedsYou counts={counts} first={first} more={mine.length > 0} />
        {!errors["Memory"] && <OwnWords facts={insights?.approvedFacts ?? null} />}
      </div>

      {!errors.Meetings && (
        <div className="rise-in mt-6" style={{ "--rise-index": 1 } as CSSProperties}>
          <BoardTimeline meetings={meetings} decisions={decisions} inMemory={insights?.decidedIn} replaced={insights?.replaced} />
        </div>
      )}
    </div>
  );
}
