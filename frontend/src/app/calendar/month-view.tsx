import { Card } from "@/components/ui/card";
import { DOT } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { WEEKDAYS, monthGrid, isSameMonth, isToday, dayKey, formatDayFull } from "@/lib/calendar";
import { MEETING_STATUS_TONE, type ScheduledMeeting } from "@/lib/meetings";
import { MeetingChip } from "./meeting-chip";
import { useDayGridKeys } from "./use-day-keys";

export function MonthView({
  cursor,
  byDay,
  active,
  onSelect,
  onNavigate,
  onActivate,
  onOpenDay,
}: {
  cursor: Date;
  byDay: Map<string, ScheduledMeeting[]>;
  active: Date;
  onSelect: (m: ScheduledMeeting) => void;
  onNavigate: (next: Date) => void;
  onActivate: (day: Date) => void;
  onOpenDay: (day: Date) => void;
}) {
  const { gridProps, cellProps } = useDayGridKeys({ active, columns: 7, onNavigate, onActivate });

  return (
    <Card className="@container overflow-hidden">
      <div className="grid grid-cols-7 border-b border-border">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-2 text-center text-xs font-medium text-muted-foreground @xl:px-3 @xl:text-left">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7" {...gridProps}>
        {monthGrid(cursor).map((day, i) => {
          const list = byDay.get(dayKey(day)) ?? [];
          const inMonth = isSameMonth(day, cursor);

          return (
            <div
              key={dayKey(day)}
              {...cellProps(day, list.length, formatDayFull(day))}
              className={cn(
                // The page reserves these two heights while it loads.
                "min-h-14 min-w-0 border-border px-1 py-0.5 @xl:min-h-28 @xl:p-2",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus",
                i % 7 !== 6 && "border-r",
                i < 35 && "border-b",
                !inMonth && "bg-surface",
              )}
            >
              <span
                className={cn(
                  "mx-auto flex h-6 min-w-6 items-center justify-center text-xs @xl:mx-0 @xl:w-fit",
                  isToday(day)
                    ? "w-6 rounded-full bg-accent font-semibold text-accent-foreground"
                    : cn("@xl:min-w-0 @xl:px-1", inMonth ? "text-foreground" : "text-subtle-foreground"),
                )}
              >
                {day.getDate()}
              </span>

              {/* No room for a name in a narrow day: a dot for each meeting, and the day opens to say them. */}
              {list.length > 0 && (
                <button
                  type="button"
                  aria-label={`Show ${formatDayFull(day)}`}
                  onClick={() => onOpenDay(day)}
                  className="flex h-6 w-full items-center justify-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus @xl:hidden"
                >
                  {list.slice(0, 3).map((m) => (
                    <span key={m.id} className={cn("size-2 rounded-full", DOT[MEETING_STATUS_TONE[m.status]])} aria-hidden />
                  ))}
                </button>
              )}
              <div className="mt-1 hidden @xl:block">
                {list.slice(0, 3).map((m) => (
                  <MeetingChip key={m.id} meeting={m} onSelect={onSelect} />
                ))}
                {list.length > 3 && (
                  <button
                    type="button"
                    onClick={() => onOpenDay(day)}
                    className="rounded px-1 py-1 text-xs text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    {list.length - 3} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
