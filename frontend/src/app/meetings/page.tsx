"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RecordLink } from "@/components/ui/record-link";
import { MeetingForm } from "@/app/calendar/meeting-form";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { DecisionBadge } from "@/components/decision-badge";
import { Badge } from "@/components/ui/badge";
import { Entry } from "@/components/ui/entry";
import {
  isScheduled,
  meetingsApi,
  scheduledOnly,
  meetingState,
  type Meeting,
} from "@/lib/meetings";
import { formatTime, startOfDay } from "@/lib/calendar";
import { decisionsApi, type DecisionBrief } from "@/lib/decisions";
import { minutesApi, type Minutes } from "@/lib/minutes";
import { graphApi, type GraphView } from "@/lib/graph";
import { packsApi, type BoardPack } from "@/lib/packs";
import { useSaved } from "@/lib/saved";
import { cn, formatDate } from "@/lib/utils";

const link = "underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** What each meeting left behind. A list that could not be read is left out, never shown as none. */
type Outcome = { decisions?: DecisionBrief[]; minutes?: Pick<Minutes, "meeting_id" | "status">[]; packs?: Pick<BoardPack, "meeting_id" | "status">[]; memory?: GraphView };

function MeetingEntry({ m, outcome, first }: { m: Meeting; outcome: Outcome; first: boolean }) {
  const memory = outcome.memory;
  const state = meetingState(m);
  const ahead = m.status === "draft" || (m.status === "scheduled" && state.label !== "Not closed");
  const decided = outcome.decisions?.filter((d) => d.meeting_id === m.id);
  const minutes = outcome.minutes?.filter((x) => x.meeting_id === m.id);
  const packs = outcome.packs?.filter((p) => p.meeting_id === m.id);
  const lines = [
    packs && ["Board pack", packs.some((p) => p.status === "published") ? "Published" : packs.length ? "Draft" : "None yet", "/packs"],
    !ahead && minutes && ["Minutes", minutes.some((x) => x.status === "final") ? "Final" : minutes.length ? "Draft" : "None yet", "/minutes"],
  ].filter((l) => !!l);

  return (
    <Entry
      margin={
        <>
          {isScheduled(m) && (
            <>
              <span className="font-medium text-foreground">{formatDate(m.scheduled_start)}</span>
              <span>{formatTime(m.scheduled_start)} – {formatTime(m.scheduled_end)}</span>
            </>
          )}
          <Badge tone={state.tone}>{state.label}</Badge>
        </>
      }
      aside={lines.length > 0 && (
        <dl className="grid grid-cols-[6.5rem_1fr] items-baseline gap-y-1.5 text-sm">
          {lines.map(([what, how, href]) => (
            <Fragment key={what}>
              <dt className="text-muted-foreground">{what}</dt>
              <dd>{how === "None yet" ? <span className="text-muted-foreground">{how}</span> : <Link href={href} className={cn(link, "text-accent-emphasis max-sm:inline-block max-sm:px-1 max-sm:py-1.5 max-sm:-mx-1")}>{how}</Link>}</dd>
            </Fragment>
          ))}
        </dl>
      )}
    >
      <RecordLink prefetch={first || undefined} href={`/meetings/${m.id}`} className={cn(link, "inline-block max-w-full py-0.5 text-lg leading-snug font-semibold break-words text-foreground")}>
        {m.title}
      </RecordLink>
      {m.location && <p className="text-sm break-words text-muted-foreground">{m.location}</p>}
      {decided && decided.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {decided.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 text-sm">
              <Link href={`/decisions#${d.id}`} className={cn(link, "min-w-0 break-words text-foreground max-sm:py-2.5")}>{d.title}</Link>
              <DecisionBadge decision={d} memory={memory} />
            </li>
          ))}
        </ul>
      )}
      {decided?.length === 0 && !ahead && m.status !== "cancelled" && <p className="mt-2 text-sm text-muted-foreground">No decision recorded</p>}
    </Entry>
  );
}

function Section({ title, meetings, outcome, children }: { title: string; meetings: Meeting[]; outcome: Outcome; children?: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-5 pt-6 text-sm font-semibold text-muted-foreground sm:px-6">
        {title}, {meetings.length}
      </h2>
      {meetings.length === 0 ? (
        children
      ) : (
        <ul className="divide-y divide-border">
          {meetings.map((m, i) => (
            <li key={m.id}><MeetingEntry m={m} outcome={outcome} first={i === 0} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function MeetingsPage() {
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const [outcome, setOutcome] = useState<Outcome>({});
  const [adding, setAdding] = useState(false);
  const canEdit = useCanEdit();

  const load = useCallback(() => {
    meetingsApi.list().then(setMeetings).catch((e) => setError(asApiError(e)));
    decisionsApi.brief().then((decisions) => setOutcome((o) => ({ ...o, decisions })), () => {});
    minutesApi.brief().then((minutes) => setOutcome((o) => ({ ...o, minutes })), () => {});
    packsApi.brief().then((packs) => setOutcome((o) => ({ ...o, packs })), () => {});
    graphApi.get().then((memory) => setOutcome((o) => ({ ...o, memory })), () => {});
  }, []);
  useEffect(load, [load]);
  useSaved(load);

  const { upcoming, past, unscheduled } = useMemo(() => {
    const now = startOfDay(new Date());
    const up: Meeting[] = [];
    const pa: Meeting[] = [];
    for (const m of scheduledOnly(meetings ?? [])) (new Date(m.scheduled_start) >= now ? up : pa).push(m);
    // A meeting with no date is neither upcoming nor past.
    return { upcoming: up, past: pa.reverse(), unscheduled: (meetings ?? []).filter((m) => !isScheduled(m)) };
  }, [meetings]);

  return (
    <div className="page">
      <PageHeader
        title="Meetings"
        description="Every board meeting, and what came out of it."
        actions={canEdit && <Button onClick={() => setAdding(true)}>New meeting</Button>}
      />
      <div className="mt-6">
        {error ? (
          <LoadFailed what="Meetings" error={error} />
        ) : meetings === null ? (
          <ListLoading what="meetings" />
        ) : (
          <Card className="divide-y divide-border">
            <Section title="Upcoming" meetings={upcoming} outcome={outcome}>
              <div className="px-5 pt-3 pb-6 text-sm text-muted-foreground sm:px-6">
                <p>No upcoming meetings.</p>
                <Link href="/calendar" className="mt-1 inline-block py-0.5 text-accent-emphasis underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                  Open the calendar
                </Link>
              </div>
            </Section>
            {past.length > 0 && <Section title="Past" meetings={past} outcome={outcome} />}
            {unscheduled.length > 0 && <Section title="Not scheduled" meetings={unscheduled} outcome={outcome} />}
          </Card>
        )}
      </div>
      <MeetingForm open={adding} editing={null} onClose={() => setAdding(false)} onSaved={load} />
    </div>
  );
}
