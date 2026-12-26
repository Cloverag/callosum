import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";
import { useCanEdit } from "@/components/session-gate";
import { formatDayFull, formatTime, startOfDay } from "@/lib/calendar";
import { MEETING_STATUS_LABEL, MEETING_STATUS_TONE, type ScheduledMeeting } from "@/lib/meetings";

function relativeDay(start: Date): string {
  const days = Math.round((startOfDay(start).getTime() - startOfDay(new Date()).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 14) return `In ${days} days`;
  return `In ${Math.round(days / 7)} weeks`;
}

export function NextMeeting({ meeting, loading }: { meeting: ScheduledMeeting | null; loading: boolean }) {
  const canEdit = useCanEdit();
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">Next meeting</h2>
      {loading ? (
        <div className="mt-3 space-y-3" aria-hidden>
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-10 w-36" />
        </div>
      ) : meeting ? (
        <>
          <p className="mt-3 text-lg font-semibold leading-snug break-words text-foreground">{meeting.title}</p>
          <p className="mt-1 text-sm text-foreground">
            {relativeDay(new Date(meeting.scheduled_start))}, {formatDayFull(new Date(meeting.scheduled_start))}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {formatTime(meeting.scheduled_start)} – {formatTime(meeting.scheduled_end)}
            {meeting.location && `, ${meeting.location}`}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link href={canEdit ? "/prepare" : `/meetings/${meeting.id}`} className={buttonVariants()}>
              {canEdit ? "Prepare meeting" : "Open meeting"}
            </Link>
            <Badge tone={MEETING_STATUS_TONE[meeting.status]}>{MEETING_STATUS_LABEL[meeting.status]}</Badge>
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-sm text-muted-foreground">No meeting is planned. Set a date, and its agenda and pack start here.</p>
          <Link href="/calendar" className={buttonVariants({ variant: "secondary", className: "mt-4" })}>Open calendar</Link>
        </>
      )}
    </Card>
  );
}
