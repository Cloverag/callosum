"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import {
  meetingsApi,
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
import { addDays, formatDayFull, startOfDay, startOfWeek } from "@/lib/calendar";
import { NeedsYou, type ActionCounts } from "./needs-you";
import { NextMeeting } from "./next-meeting";
import { OwnWords } from "./own-words";
import { RecentDecisions } from "./recent-decisions";

type Source = "Commitments" | "Meetings" | "Decisions" | "Facts to approve" | "Access requests" | "Duplicate names" | "Institutional memory";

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
    apiClient.getPendingConflicts().then(setConflicts).catch(failed("Duplicate names"));
    insightsApi.get().then(setInsights).catch(failed("Institutional memory"));
    if (canEdit) factsApi.list().then((queue) => setFacts(queue.total)).catch(failed("Facts to approve"));
    if (seesAccess) peopleApi.requests().then((list) => setRequests(list.length)).catch(failed("Access requests"));
  }, [canEdit, seesAccess]);

  const upcoming = useMemo(() => {
    const now = startOfDay(new Date());
    // Unscheduled meetings have no date to compare, so they are not 'upcoming'.
    return scheduledOnly(meetings ?? []).filter((m) => new Date(m.scheduled_start) >= now && isAhead(m));
  }, [meetings]);

  const counts: ActionCounts | null = useMemo(() => {
    // Not gated on `insights`: a graph outage must not hide the work that is waiting.
    if (!meetings || !conflicts) return null;
    return {
      overdue,
      decisions: decisions?.filter((d) => d.status === "proposed").length ?? null,
      facts: canEdit ? facts : undefined,
      requests: seesAccess ? requests : undefined,
      conflicts: conflicts.length,
      meetings: upcoming.filter((m) => m.status === "draft" || m.status === "scheduled").length,
    };
  }, [meetings, conflicts, overdue, decisions, upcoming, facts, requests, canEdit, seesAccess]);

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
      clauses.push(`${conflicts.length} duplicate name${conflicts.length === 1 ? "" : "s"} to settle`);
    }

    return clauses.length
      ? new Intl.ListFormat("en").format(clauses)
      : overdue === null
        ? "No meetings this week"
        : "No meetings this week, and nothing is overdue";
  }, [meetings, conflicts, overdue, facts, errors.Commitments]);

  const firstError = Object.values(errors)[0];
  const noCounts = errors.Meetings !== undefined || errors["Duplicate names"] !== undefined;

  return (
    <div className="page @container">
      {/* Tall enough for the sentence and the date from the start, so nothing below jumps when they arrive. */}
      <div className="min-h-22 sm:min-h-17">
        <PageHeader title={brief ?? "Today"} tab="Today" description={brief ? formatDayFull(new Date()) : undefined} />
      </div>

      {/* Said once, by name. What needs the missing data is left out, not left loading. */}
      {firstError && (
        <div className="mt-6">
          <LoadFailed what={new Intl.ListFormat("en").format(Object.keys(errors))} error={firstError} />
        </div>
      )}

      {/* What to do on the left, what is proved on the right. */}
      <div className="rise-in mt-8 grid gap-6 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] @4xl:items-start">
        <div className="space-y-6">
          {!noCounts && <NeedsYou counts={counts} />}
          {!errors.Meetings && <NextMeeting meeting={upcoming[0] ?? null} loading={meetings === null} />}
        </div>
        {!errors["Institutional memory"] && <OwnWords facts={insights?.approvedFacts ?? null} />}
      </div>

      {!errors.Decisions && (
        <div className="rise-in mt-6" style={{ "--rise-index": 1 } as CSSProperties}>
          <RecentDecisions decisions={decisions?.slice(0, 5) ?? null} meetings={meetings} />
        </div>
      )}
    </div>
  );
}
