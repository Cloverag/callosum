import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WEEKDAYS, weekDays, isToday, dayKey, formatDayFull } from "@/lib/calendar";
import type { ScheduledMeeting } from "@/lib/meetings";
import { MeetingChip } from "./meeting-chip";
import { useDayGridKeys } from "./use-day-keys";

/** Seven columns where they fit, seven rows where they do not. */
export function WeekView({
  cursor,
  byDay,
  active,
  onSelect,
  onNavigate,
  onActivate,
}: {
  cursor: Date;
  byDay: Map<string, ScheduledMeeting[]>;
  active: Date;
  onSelect: (m: ScheduledMeeting) => void;
  onNavigate: (next: Date) => void;
  onActivate: (day: Date) => void;
}) {
  const { gridProps, cellProps } = useDayGridKeys({ active, columns: 7, onNavigate, onActivate });

  return (
    <Card className="@container overflow-hidden">
      <div className="grid divide-y divide-border @3xl:grid-cols-7 @3xl:divide-x @3xl:divide-y-0" {...gridProps}>
        {weekDays(cursor).map((day, i) => {
          const list = byDay.get(dayKey(day)) ?? [];

          return (
            <div
              key={dayKey(day)}
              {...cellProps(day, list.length, formatDayFull(day))}
              className="flex min-w-0 gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus @3xl:block @3xl:min-h-96 @3xl:px-2"
            >
              <div className="flex w-16 shrink-0 items-center gap-1.5 self-start text-xs font-medium text-muted-foreground @3xl:w-auto @3xl:px-1">
                {WEEKDAYS[i]}
                <span
                  className={cn(
                    "flex size-6 items-center justify-center text-sm",
                    isToday(day) ? "rounded-full bg-accent font-semibold text-accent-foreground" : "text-foreground",
                  )}
                >
                  {day.getDate()}
                </span>
              </div>
              <div className="min-w-0 flex-1 @3xl:mt-2">
                {list.map((m) => (
                  <MeetingChip key={m.id} meeting={m} onSelect={onSelect} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
