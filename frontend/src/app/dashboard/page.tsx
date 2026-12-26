"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { LayoutDashboard } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import type { StatSegment } from "@/components/ui/stat-bar";
import {
  meetingsApi,
  MEETING_STATUSES,
  MEETING_STATUS_DOT,
  MEETING_STATUS_LABEL,
  type Meeting,
  scheduledOnly,
} from "@/lib/meetings";
import { apiClient, type EntityConflict } from "@/lib/api";
import { insightsApi, type DashboardInsights } from "@/lib/insights";
import { commitmentsApi, isOverdue, todayLocal } from "@/lib/commitments";
import { factsApi } from "@/lib/facts";
import { peopleApi } from "@/lib/people";
import { useCanEdit, useSession } from "@/components/session-gate";
import { decisionsApi, type Decision } from "@/lib/decisions";
import { addDays, startOfDay, startOfWeek } from "@/lib/calendar";
import { DailyBrief } from "./daily-brief";
import { MeetingHero } from "./meeting-hero";
import { InstitutionalMemoryBand } from "./institutional-memory-band";
import { BoardReadiness } from "./board-readiness";
import { NeedsYou, type ActionCounts } from "./needs-you";
import { MemoryHealth } from "./memory-health";
import { GraphQualityPanel } from "./graph-quality";
import { MemoryGrowth } from "./memory-growth";
import { RecentDecisions } from "./recent-decisions";
import { ApprovedFacts } from "./approved-facts";

type Source = "Commitments" | "Meetings" | "Decisions" | "Facts to approve" | "Access requests" | "Entity conflicts" | "Institutional memory";

/** A cancelled or finished meeting is not one to get ready for. */
const isAhead = (m: Meeting) => m.status !== "cancelled" && m.status !== "completed";

export default function DashboardPage() {
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Source, ApiError>>>({});
  const [conflicts, setConflicts] = useState<EntityConflict[] | null>(null);
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [facts, setFacts] = useState<number | null>(null);
  const [requests, setRequests] = useState<number | null>(null);

  const [overdue, setOverdue] = useState<number | null>(null);
  const canEdit = useCanEdit();
  const role = useSession()?.context.role;
  const seesAccess = role === "founder" || role === "admin";

  useEffect(() => {
    const failed = (source: Source) => (e: unknown) =>
      setErrors((prev) => ({ ...prev, [source]: asApiError(e) }));
    meetingsApi.list().then(setMeetings).catch(failed("Meetings"));
    commitmentsApi
      .list()
      .then((all) => setOverdue(all.filter((c) => isOverdue(c, todayLocal())).length))
      .catch(failed("Commitments"));
    decisionsApi.list().then(setDecisions).catch(failed("Decisions"));
    // Routed into `errors` like the meetings load, not into an empty array.
    // This call returned 500 for four days while the page showed "2 name conflicts
    // awaiting your review" from a client-side fallback — the daily brief and the
    // Needs You count were both reading invented rows. A count the page cannot
    // stand behind must not appear at all.
    apiClient.getPendingConflicts().then(setConflicts).catch(failed("Entity conflicts"));
    insightsApi.get().then(setInsights).catch(failed("Institutional memory"));
    if (canEdit) factsApi.list().then((queue) => setFacts(queue.total)).catch(failed("Facts to approve"));
    if (seesAccess) peopleApi.requests().then((list) => setRequests(list.length)).catch(failed("Access requests"));
  }, [canEdit, seesAccess]);

  const upcoming = useMemo(() => {
    const now = startOfDay(new Date());
    // Unscheduled meetings have no date to compare, so they are not 'upcoming'.
    return scheduledOnly(meetings ?? []).filter((m) => new Date(m.scheduled_start) >= now && isAhead(m));
  }, [meetings]);

  const nextMeeting = upcoming[0] ?? null;

  const counts: ActionCounts | null = useMemo(() => {
    // Not gated on `insights`: a graph outage must not hide the work that is waiting.
    if (!meetings || !conflicts) return null;
    return {
      overdue,
      decisions: decisions?.filter((d) => d.status === "proposed").length ?? insights?.pending.decisionsToSign ?? null,
      facts: canEdit ? facts : undefined,
      requests: seesAccess ? requests : undefined,
      conflicts: conflicts.length,
      meetings: upcoming.filter((m) => m.status === "draft" || m.status === "scheduled").length,
      docs: insights?.pending.docsToIngest ?? null,
    };
  }, [meetings, conflicts, overdue, insights, decisions, upcoming, facts, requests, canEdit, seesAccess]);

  /**
   * The orientation line, assembled here rather than stored as prose.
   *
   * Every number is counted from the records the cards render, so the brief cannot
   * contradict the page beneath it. Clauses with nothing to report are dropped.
   */
  const brief: string | null = useMemo(() => {
    if (!meetings || !conflicts || (overdue === null && !errors.Commitments)) return null;
    const weekStart = startOfWeek(new Date());
    const weekEnd = addDays(weekStart, 7);
    const thisWeek = scheduledOnly(meetings).filter((m) => {
      const start = new Date(m.scheduled_start);
      return start >= weekStart && start < weekEnd && isAhead(m);
    }).length;

    const clauses: string[] = [];
    if (overdue) clauses.push(`${overdue} overdue commitment${overdue === 1 ? "" : "s"}`);
    if (facts) clauses.push(`${facts} fact${facts === 1 ? "" : "s"} to approve`);
    if (thisWeek > 0) clauses.push(`${thisWeek} meeting${thisWeek === 1 ? "" : "s"} this week`);
    if (conflicts.length > 0) {
      clauses.push(`${conflicts.length} name conflict${conflicts.length === 1 ? "" : "s"} awaiting your review`);
    }

    return clauses.length
      ? `${new Intl.ListFormat("en").format(clauses)}.`
      : overdue === null
        ? "No meetings this week."
        : "No meetings this week, and nothing is overdue.";
  }, [meetings, conflicts, overdue, facts, errors.Commitments]);

  const statusSegments: StatSegment[] = useMemo(() => {
    const byStatus = new Map<Meeting["status"], number>();
    for (const m of meetings ?? []) byStatus.set(m.status, (byStatus.get(m.status) ?? 0) + 1);
    return MEETING_STATUSES.filter((s) => (byStatus.get(s) ?? 0) > 0).map((s) => ({
      label: MEETING_STATUS_LABEL[s],
      value: byStatus.get(s)!,
      color: MEETING_STATUS_DOT[s],
    }));
  }, [meetings]);

  const firstError = Object.values(errors)[0];
  const noCounts = errors.Meetings !== undefined || errors["Entity conflicts"] !== undefined;
  const noMemory = errors["Institutional memory"] !== undefined;

  return (
    <div className="p-8">
      <PageHeader title="Dashboard" description="What needs you now, and whether the memory can be trusted." icon={<LayoutDashboard />} />

      {/* A failed load is stated once, at the top, by name. A card that needs the missing
          data is left out below: its skeleton would pulse forever, which reads as "still
          loading". */}
      {firstError && (
        <div className="mt-6">
          <LoadFailed what={Object.keys(errors).join(" and ")} error={firstError} />
        </div>
      )}

      {/*
       * The entrance choreography — L4, `rules.md` §6 (2026-08-13).
       *
       * `--rise-index` is the band's place in the reading order, not a delay in
       * milliseconds: the page states the order it wants to be read in, and
       * `globals.css` owns what a beat is worth. Indices are contiguous and
       * ascend down the page, which is the only thing that makes the effect read
       * as one movement rather than four unrelated fades.
       *
       * It is deliberately on the three BANDS and not on their cards. Twelve
       * elements arriving one after another is a loading screen impersonating a
       * page; three is a page settling. The cards inside a band share their
       * band's beat, and `NeedsYou` keeps its own internal row stagger, which is
       * a list assembling rather than a second entrance.
       */}
      <div className="rise-in mt-6" style={{ "--rise-index": 0 } as CSSProperties}>
        {!noCounts && <DailyBrief brief={brief} />}
      </div>

      {/* Band A — operational: what needs me now.
          The hero spans the full width and the two supporting cards sit beneath
          it at equal weight. Previously all three shared a 2:1 split, which gave
          the next board meeting the same visual weight as a progress card and
          left the hero's own content cramped into two thirds. One focal surface,
          then its supports — hierarchy from size and position, not more colour. */}
      <div className="rise-in mt-8 flex flex-col gap-6" style={{ "--rise-index": 1 } as CSSProperties}>
        {!errors.Meetings && <MeetingHero meeting={nextMeeting} loading={meetings === null} />}
        <div className="grid gap-6 lg:grid-cols-2">
          {!noCounts && <NeedsYou counts={counts} />}
          <BoardReadiness readiness={insights?.readiness ?? null} />
        </div>
      </div>

      {/* Band B — system health: can I trust the memory?
          Band separation is 40px (the `2xl` step). It was 48px, which is not a
          step on the scale DESIGN.md declares — the page was the only thing
          deciding how far apart its own bands sat.

          The section used to open with a 10px uppercase eyebrow — the quietest
          type in the system introducing half the page. It now opens on the
          second focal surface, which is what `--focal-memory` was declared for. */}
      <div className="rise-in mt-10" style={{ "--rise-index": 2 } as CSSProperties}>
        {!noMemory && <InstitutionalMemoryBand memory={insights?.memory ?? null} />}
        <div className="mt-6 flex flex-col gap-8">
          <div className="grid gap-8 lg:grid-cols-2">
            {/* Newest five; the card links to /decisions for the rest. */}
            {!errors.Decisions && <RecentDecisions decisions={decisions?.slice(0, 5) ?? null} />}
            {!noMemory && <ApprovedFacts facts={insights?.approvedFacts ?? null} />}
          </div>
          {/* The analytics a founder checks occasionally, not daily: folded so the
              page answers "what needs me" without scrolling past three charts.
              Native <details> keeps it keyboard-operable with no extra state. */}
          {!noMemory && <details className="group">
            <summary className="w-fit cursor-pointer rounded-[12px] px-3 py-2 text-sm font-medium text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface">
              <span className="group-open:hidden">Show memory health, graph quality and growth</span>
              <span className="hidden group-open:inline">Hide memory analytics</span>
            </summary>
            <div className="mt-6 flex flex-col gap-8">
              <MemoryHealth
                memory={insights?.memory ?? null}
                reviewVelocity={insights?.reviewVelocity ?? null}
                statusSegments={statusSegments}
              />
              <GraphQualityPanel quality={insights?.quality ?? null} />
              <MemoryGrowth growth={insights?.memoryGrowth ?? null} />
            </div>
          </details>}
        </div>
      </div>
    </div>
  );
}
