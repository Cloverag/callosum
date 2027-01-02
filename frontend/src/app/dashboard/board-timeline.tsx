import Link from "next/link";
import { RecordLink } from "@/components/ui/record-link";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";
import { formatTime, startOfDay } from "@/lib/calendar";
import { decisionState, type DecisionBrief } from "@/lib/decisions";
import { scheduledOnly, type Meeting, type ScheduledMeeting } from "@/lib/meetings";
import { cn, formatDate } from "@/lib/utils";

const PAST = 3;
const AHEAD = 2;

export function relativeDay(start: Date): string {
  const days = Math.round((startOfDay(start).getTime() - startOfDay(new Date()).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 14) return `In ${days} days`;
  return `In ${Math.round(days / 7)} weeks`;
}

/** A stop on the line. Down the page where it is narrow, across it where there is room. */
const stop =
  "relative pb-8 pl-8 last:pb-0 before:absolute before:top-2 before:bottom-0 before:left-[7px] before:w-0.5 " +
  "@3xl:min-w-0 @3xl:pt-9 @3xl:pr-5 @3xl:pb-0 @3xl:pl-0 @3xl:before:inset-x-0 @3xl:before:top-[7px] @3xl:before:bottom-auto @3xl:before:h-0.5 @3xl:before:w-auto";
const link = "break-words max-sm:inline-block max-sm:py-1.5 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** The board's meetings in order, what each one decided, and where today falls between them. */
export function BoardTimeline({ meetings, decisions, inMemory = {}, replaced = [] }: {
  meetings: Meeting[] | null;
  decisions: DecisionBrief[] | null;
  /** Titles a later decision replaced, as the memory has it. */
  replaced?: string[];
  /** What the approved facts say each meeting decided, by title: more than the board has recorded, sometimes. */
  inMemory?: Record<string, { count: number; documentId: string }>;
}) {
  const canEdit = useCanEdit();
  const now = startOfDay(new Date());
  const held = scheduledOnly(meetings ?? [])
    .filter((m) => m.status !== "cancelled")
    .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
  // A meeting later today is still ahead; one that has ended is not.
  const isAhead = (m: ScheduledMeeting) => new Date(m.scheduled_start) >= now && m.status !== "completed";
  const past = held.filter((m) => !isAhead(m)).slice(-PAST);
  const ahead = held.filter(isAhead).slice(0, AHEAD);

  const decided = (m: ScheduledMeeting) => decisions?.filter((d) => d.meeting_id === m.id) ?? [];

  return (
    <Card className="@container p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold text-foreground">Your board, meeting by meeting</h2>
        <Link href="/decisions" className={cn(link, "text-sm font-medium text-accent-emphasis")}>All decisions</Link>
      </div>

      {meetings === null ? (
        <div className="mt-6 grid gap-5 @3xl:grid-cols-4" aria-hidden>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 w-full" />)}
        </div>
      ) : (
        <ol className="mt-6 @3xl:flex">
          {past.map((m) => {
            const made = decided(m);
            return (
              <li key={m.id} className={cn(stop, "before:bg-accent @3xl:flex-1")}>
                <span className="absolute top-0 left-0 size-4 rounded-full border-4 border-surface-raised bg-accent ring-2 ring-accent" aria-hidden />
                <p className="text-xs text-muted-foreground">{formatDate(m.scheduled_start)}</p>
                <RecordLink href={`/meetings/${m.id}`} className={cn(link, "font-semibold text-foreground")}>{m.title}</RecordLink>
                {made.length > 0 ? (
                  <ul className="mt-3 space-y-3">
                    {made.slice(0, 3).map((d) => (
                      <li key={d.id}>
                        <Link href={`/decisions/${d.id}`} className={cn(link, "block text-sm text-foreground max-sm:block")}>{d.title}</Link>
                        <Badge tone={decisionState(d, replaced.includes(d.title)).tone} className="mt-0.5 font-normal text-muted-foreground">{decisionState(d, replaced.includes(d.title)).label}</Badge>
                      </li>
                    ))}
                    {made.length > 3 && <li className="text-xs text-muted-foreground">and {made.length - 3} more</li>}
                  </ul>
                ) : (
                  decisions && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      No decision recorded
                      {inMemory[m.title] && <>, but <Link href={`/documents/${inMemory[m.title].documentId}`} className={cn(link, "text-accent-emphasis")}>{inMemory[m.title].count} in the transcript</Link></>}
                    </p>
                  )
                )}
              </li>
            );
          })}

          <li className={cn(stop, "before:bg-border-strong @3xl:w-24 @3xl:flex-none")}>
            <span className="absolute top-0 left-0 size-4 rounded-full bg-ribbon" aria-hidden />
            <span className="inline-block rounded-(--radius-control) bg-ribbon px-2 py-0.5 text-xs font-semibold text-cover">Today</span>
          </li>

          {ahead.map((m, i) => (
            <li key={m.id} className={cn(stop, "before:bg-border-strong @3xl:flex-1")}>
              <span className="absolute top-0 left-0 size-4 rounded-full border-2 border-accent bg-surface-raised" aria-hidden />
              <p className="text-xs text-muted-foreground">{formatDate(m.scheduled_start)}, {formatTime(m.scheduled_start)}</p>
              <RecordLink href={`/meetings/${m.id}`} className={cn(link, "font-semibold text-foreground")}>{m.title}</RecordLink>
              <p className="mt-3 text-sm text-muted-foreground">{relativeDay(new Date(m.scheduled_start))}</p>
              {i === 0 && canEdit && (
                <div className="mt-3"><Link prefetch href="/prepare" className={buttonVariants({ size: "sm" })}>Prepare meeting</Link></div>
              )}
            </li>
          ))}
          {ahead.length === 0 && (
            <li className={cn(stop, "before:bg-border-strong @3xl:flex-1")}>
              <span className="absolute top-0 left-0 size-4 rounded-full border-2 border-dashed border-border-strong bg-surface-raised" aria-hidden />
              <p className="text-sm text-muted-foreground">No meeting is planned.</p>
              <div className="mt-3"><Link href="/calendar" className={buttonVariants({ variant: "secondary", size: "sm" })}>Open calendar</Link></div>
            </li>
          )}
        </ol>
      )}
      {decisions?.length === 0 && meetings !== null && <p className="mt-6 text-sm text-muted-foreground">No decisions yet.</p>}
    </Card>
  );
}
