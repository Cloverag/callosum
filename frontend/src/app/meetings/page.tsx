"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Entry } from "@/components/ui/entry";
import {
  isScheduled,
  meetingsApi,
  scheduledOnly,
  MEETING_STATUS_LABEL,
  MEETING_STATUS_TONE,
  type Meeting,
} from "@/lib/meetings";
import { formatTime, startOfDay } from "@/lib/calendar";
import { MaterialList } from "./material-list";
import { cn, formatDate } from "@/lib/utils";

function MeetingEntry({ m }: { m: Meeting }) {
  // Material is read only once opened: one request a meeting is too many for a list.
  const [open, setOpen] = useState(false);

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
          <Badge tone={MEETING_STATUS_TONE[m.status]}>{MEETING_STATUS_LABEL[m.status]}</Badge>
        </>
      }
    >
      <Link
        href={`/meetings/${m.id}`}
        className="inline-block max-w-full py-0.5 font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {m.title}
      </Link>
      {m.location && <p className="text-sm break-words text-muted-foreground">{m.location}</p>}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mt-1 flex items-center gap-1 rounded py-1 text-sm text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        Material
        <ChevronDown className={cn("size-4 transition-transform duration-(--duration-hover)", open && "rotate-180")} aria-hidden />
      </button>
      {open && <MaterialList meetingId={m.id} />}
    </Entry>
  );
}

function Section({ title, meetings, children }: { title: string; meetings: Meeting[]; children?: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-5 pt-5 text-sm font-semibold text-foreground sm:px-6">
        {title} · {meetings.length}
      </h2>
      {meetings.length === 0 ? (
        children
      ) : (
        <ul className="divide-y divide-border">
          {meetings.map((m) => (
            <li key={m.id}><MeetingEntry m={m} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function MeetingsPage() {
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    meetingsApi.list().then(setMeetings).catch((e) => setError(asApiError(e)));
  }, []);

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
      <PageHeader title="Meetings" />
      <div className="mt-6">
        {error ? (
          <LoadFailed what="Meetings" error={error} />
        ) : meetings === null ? (
          <ListLoading what="meetings" />
        ) : (
          <Card className="divide-y divide-border">
            <Section title="Upcoming" meetings={upcoming}>
              <div className="px-5 pt-3 pb-6 text-sm text-muted-foreground sm:px-6">
                <p>No upcoming meetings.</p>
                <Link href="/calendar" className="mt-1 inline-block py-0.5 text-accent-emphasis underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                  Open the calendar
                </Link>
              </div>
            </Section>
            {past.length > 0 && <Section title="Past" meetings={past} />}
            {unscheduled.length > 0 && <Section title="Not scheduled" meetings={unscheduled} />}
          </Card>
        )}
      </div>
    </div>
  );
}
