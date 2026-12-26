import * as React from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Entry } from "@/components/ui/entry";
import { addDays, dayKey, formatDayFull, formatTime } from "@/lib/calendar";
import { MEETING_STATUS_LABEL, MEETING_STATUS_TONE, type ScheduledMeeting } from "@/lib/meetings";

export function DayView({
  cursor,
  byDay,
  onSelect,
  onNavigate,
}: {
  cursor: Date;
  byDay: Map<string, ScheduledMeeting[]>;
  onSelect: (m: ScheduledMeeting) => void;
  onNavigate: (next: Date) => void;
}) {
  const list = byDay.get(dayKey(cursor)) ?? [];

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    // Only when the day itself has focus, not a meeting inside it.
    if (e.target !== e.currentTarget) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    onNavigate(addDays(cursor, e.key === "ArrowLeft" ? -1 : 1));
  }

  return (
    <Card
      className="overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
      tabIndex={0}
      role="group"
      aria-label={`Meetings on ${formatDayFull(cursor)}. Use the left and right arrow keys to change day.`}
      onKeyDown={onKeyDown}
    >
      {list.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground sm:p-6">No meetings on {formatDayFull(cursor)}.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((m) => (
            <li key={m.id}>
              <Entry
                margin={
                  <>
                    <span>{formatTime(m.scheduled_start)} – {formatTime(m.scheduled_end)}</span>
                    <Badge tone={MEETING_STATUS_TONE[m.status]}>{MEETING_STATUS_LABEL[m.status]}</Badge>
                  </>
                }
              >
                <button
                  type="button"
                  onClick={() => onSelect(m)}
                  className="max-w-full py-0.5 text-left font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  {m.title}
                </button>
                {m.location && <p className="text-sm break-words text-muted-foreground">{m.location}</p>}
              </Entry>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
