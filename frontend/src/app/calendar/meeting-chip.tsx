import { formatTime } from "@/lib/calendar";
import { MEETING_STATUS_LABEL, type MeetingStatus, type ScheduledMeeting } from "@/lib/meetings";

/** Scheduled and completed are what the date already says. */
const SAID: ReadonlySet<MeetingStatus> = new Set(["draft", "in_progress", "cancelled"]);

/** A meeting inside a day of the month or week, in words. */
export function MeetingChip({ meeting, onSelect }: { meeting: ScheduledMeeting; onSelect: (m: ScheduledMeeting) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(meeting)}
      className="block w-full rounded px-1 py-1 text-left text-xs break-words text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      {formatTime(meeting.scheduled_start)} <span className="font-medium text-foreground">{meeting.title}</span>
      {SAID.has(meeting.status) && <span>, {MEETING_STATUS_LABEL[meeting.status].toLowerCase()}</span>}
    </button>
  );
}
