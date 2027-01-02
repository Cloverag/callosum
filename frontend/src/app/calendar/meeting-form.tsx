"use client";

import * as React from "react";
import { readWhen } from "@/lib/read-work";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { dayKey } from "@/lib/calendar";
import { formatDate } from "@/lib/utils";
import {
  MEETING_STATUS_LABEL,
  changesBetween,
  meetingsApi,
  type Meeting,
  type MeetingStatus,
} from "@/lib/meetings";
import { ApiError } from "@/lib/http";
import { deviceZone, timeIn } from "@/lib/profile";
import { useSession } from "@/components/session-gate";
import { SaveFailed } from "@/components/ui/save-failed";

/** Somebody else saved first: their copy, read after ours was refused, so the reader can choose. */
type Conflict = { theirs: Meeting; current: number };

// The browser's own date and time controls, dressed as <Input>.
const field =
  "h-10 w-full rounded-(--radius-control) border border-field bg-surface-raised px-3 text-sm text-foreground " +
  "transition-colors duration-(--duration-hover) " +
  "focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus " +
  "disabled:opacity-50";

const toDateInput = (iso: string) => dayKey(new Date(iso));
const toTimeInput = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Stops at the end of the day rather than running into the next one. */
const anHourAfter = (time: string) => (time >= "23:00" ? "23:59" : `${String(Number(time.slice(0, 2)) + 1).padStart(2, "0")}${time.slice(2)}`);

function todayInput(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function MeetingForm({
  open,
  editing,
  defaultDate,
  defaultTitle = "",
  said,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: Meeting | null;
  /** Pre-fills the date field when creating (e.g. the day the user pressed Enter on). */
  defaultDate?: Date | null;
  defaultTitle?: string;
  /** What was said about it in the panel. A day or an hour in it is filled in; without one the day is left empty, never guessed. */
  said?: string;
  onClose: () => void;
  /** Called after a successful create, update or transition, so the caller can refetch. */
  onSaved?: () => void;
}) {
  const [title, setTitle] = React.useState("");
  const [date, setDate] = React.useState("");
  const [start, setStart] = React.useState("09:00");
  const [end, setEnd] = React.useState("10:00");
  const [location, setLocation] = React.useState("");
  const [status, setStatus] = React.useState<MeetingStatus>("draft");
  const [saveError, setSaveError] = React.useState<React.ReactNode>(null);
  const [conflict, setConflict] = React.useState<Conflict | null>(null);
  const [saving, setSaving] = React.useState(false);
  // The server's copy once it is newer than `editing`: our own half-finished save, or their
  // version after a conflict. Saving against `editing` again would be refused as stale.
  const [newer, setNewer] = React.useState<Meeting | null>(null);
  const base = newer ?? editing;
  // The only two that can be chosen here. Starting, closing and cancelling are final or nearly so: they are
  // done on the meeting's own page, which says what each of them means.
  const statuses: readonly MeetingStatus[] = editing && !["draft", "scheduled"].includes(editing.status) ? [editing.status] : ["draft", "scheduled"];

  React.useEffect(() => {
    if (!open) return;
    if (editing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing, left as-is: seeds the form from `editing` each time the dialog opens.
      setTitle(editing.title);
      // A draft may have no day yet. It stays empty: one that is filled in here would be saved.
      setDate(editing.scheduled_start ? toDateInput(editing.scheduled_start) : "");
      setStart(editing.scheduled_start ? toTimeInput(editing.scheduled_start) : "09:00");
      setEnd(editing.scheduled_end ? toTimeInput(editing.scheduled_end) : "10:00");
      setLocation(editing.location ?? "");
      setStatus(editing.status);
    } else {
      setTitle(defaultTitle);
      const when = readWhen(said ?? "");
      setDate(when.date ?? (said ? "" : dayKey(defaultDate ?? new Date())));
      setStart(when.start ?? "09:00");
      setEnd(when.start ? anHourAfter(when.start) : "10:00");
      setLocation("");
      setStatus("draft");
    }
    setSaveError(null);
    setConflict(null);
    setNewer(null);
  }, [open, editing, defaultDate, defaultTitle, said]);

  /** A meeting that has no day yet can be renamed without one, until it is scheduled. */
  const mayWait = base !== null && !base.scheduled_start && status !== "scheduled";
  /** What the inputs say, for a meeting as it is on record. */
  const shown = (m: Meeting) => [m.scheduled_start ? toDateInput(m.scheduled_start) : "", m.scheduled_start ? toTimeInput(m.scheduled_start) : "09:00", m.scheduled_end ? toTimeInput(m.scheduled_end) : "10:00"];
  const moves = (m: Meeting) => shown(m).join() !== [date, start, end].join();
  const moved = base === null || moves(base);
  /** Seen from another time zone it can run past midnight, which the one date field does not show. */
  const overnight = !!base?.scheduled_start && !!base.scheduled_end && toDateInput(base.scheduled_start) !== toDateInput(base.scheduled_end);
  const nextDay = overnight && end !== "" && end <= start;
  const backwards = moved && !nextDay && start !== "" && end !== "" && end <= start;
  const needed = [title.trim() === "" && "title", date === "" && !mayWait && "date", start === "" && "start", end === "" && "end"].filter((n) => n !== false);

  /** Local date + time inputs to the ISO instant the API stores. */
  function isoAt(time: string, later = false): string | null {
    if (date === "") return null;
    const at = new Date(`${date}T${time}`);
    if (later) at.setDate(at.getDate() + 1);
    return at.toISOString();
  }

  // Only where the clocks differ on that day: two zones can agree in winter and not in summer.
  const companyZone = useSession()?.context.company?.time_zone;
  const starts = date !== "" && start !== "" ? new Date(`${date}T${start}`) : null;
  const companyTime = companyZone && starts && timeIn(companyZone, starts) !== timeIn(deviceZone(), starts) ? timeIn(companyZone, starts) : null;

  /** Saves against a known version, so "Keep my changes" can run the same save against theirs. */
  async function save(againstVersion: number | null, theirs?: Meeting) {
    setSaving(true);
    setSaveError(null);
    try {
      let current: Meeting;
      if (!base || againstVersion === null) {
        current = await meetingsApi.create({
          title,
          scheduled_start: isoAt(start),
          scheduled_end: isoAt(end),
          location: location.trim() === "" ? null : location,
        });
        // From here on it exists: pressing Save again must not make a second one.
        setNewer(current);
      } else {
        // Only what changed. Sending the whole form would clear every field the user
        // left empty, because the API reads `null` as "clear this".
        const changes = changesBetween(base, {
          title,
          ...(moved && { scheduled_start: isoAt(start), scheduled_end: isoAt(end, nextDay) }),
          location: location.trim() === "" ? null : location,
        });
        current = base;
        if (Object.keys(changes).length > 0) {
          current = await meetingsApi.update(base.id, againstVersion, changes);
          setNewer(current);
        }
      }
      // Status is not a field of either request: it moves through the state machine, so it
      // is a second call and only when it differs. A new meeting always starts as a draft.
      // One that was not touched here is theirs to choose, and stays.
      if (status !== (editing?.status ?? "draft") && status !== (theirs ?? current).status) {
        try {
          await meetingsApi.transition(current.id, status, current === base ? (againstVersion ?? current.version) : current.version);
        } catch (error) {
          // The calendar behind this form must show the half that did save.
          if (current !== base) onSaved?.();
          throw error;
        }
      }
      setConflict(null);
      onSaved?.();
      onClose();
    } catch (error) {
      await handleSaveError(error);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveError(error: unknown) {
    // "http_error" is a server in between: Meridian's own refusals have a name, and were not saved.
    if (!(error instanceof ApiError) || error.status === 0 || (error.status >= 500 && error.code === "http_error")) {
      // The answer was lost, which says nothing about the save. What is on record does.
      const now = editing && (await meetingsApi.get(editing.id).catch(() => null));
      onSaved?.();
      if (now && now.version !== editing.version && now.status === status && !moves(now) && now.title === title.trim() && (now.location ?? "") === location.trim()) return onClose();
      setSaveError(editing ? "Meridian did not answer, so this may not have been saved. Save it again." : "Meridian did not answer, so this meeting may have been made. Look in the calendar before you save it again.");
      return;
    }

    // The one refusal the reader can settle, so it is shown as a choice, with what is there now.
    if (error.isStale && editing) {
      onSaved?.(); // what is behind this form is out of date, and "Edit" would open it again
      // If their version cannot be read either, the message below still says what happened.
      const theirs = await meetingsApi.get(editing.id).catch(() => null);
      const versions = error.versions;
      if (theirs && versions) {
        setConflict({ theirs, current: versions.current });
        return;
      }
      setSaveError("This meeting changed while you were editing it. Reopen it to see the current version.");
      return;
    }

    // Everything else: the server already said why.
    setSaveError(<SaveFailed error={error} />);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!saving) await save(base ? base.version : null);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? "Edit meeting" : "New meeting"}
      needed={needed}
      failed={saveError}
      footer={
        <>
          <DialogCancel />
          <Button type="submit" form="meeting-form" loading={saving} disabled={conflict !== null || backwards || needed.length > 0}>
            {editing ? "Save changes" : "Create meeting"}
          </Button>
        </>
      }
    >
      {conflict && (
        // Nothing is settled for the reader: keeping either copy silently is how an edit is lost.
        <div role="alert" aria-live="assertive" className="mb-5 border-b border-border pb-5">
          <p className="text-sm font-medium text-foreground">
            Someone else saved this meeting while you were editing.
          </p>
          <dl className="mt-2 space-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-muted-foreground">Their title</dt>
              <dd className="min-w-0 break-words text-foreground">{conflict.theirs.title}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-muted-foreground">Their time</dt>
              <dd className="min-w-0 break-words text-foreground">{conflict.theirs.scheduled_start ? `${formatDate(conflict.theirs.scheduled_start)}, ${timeIn(deviceZone(), new Date(conflict.theirs.scheduled_start))}` : "No day yet"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-muted-foreground">Their location</dt>
              <dd className="min-w-0 break-words text-foreground">{conflict.theirs.location ?? "None"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-muted-foreground">Their status</dt>
              <dd className="min-w-0 break-words text-foreground">{MEETING_STATUS_LABEL[conflict.theirs.status]}</dd>
            </div>
          </dl>

          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                const t = conflict.theirs;
                setTitle(t.title);
                setDate(t.scheduled_start ? toDateInput(t.scheduled_start) : "");
                setStart(t.scheduled_start ? toTimeInput(t.scheduled_start) : "09:00");
                setEnd(t.scheduled_end ? toTimeInput(t.scheduled_end) : "10:00");
                setLocation(t.location ?? "");
                setStatus(t.status);
                setNewer(t);
                setConflict(null);
              }}
            >
              Load their version
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => {
                setConflict(null);
                void save(conflict.current, conflict.theirs);
              }}
            >
              Keep my changes
            </Button>
          </div>
        </div>
      )}

      <form id="meeting-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="mtg-title" className="text-sm font-medium text-foreground">
            Title
          </label>
          <Input
            id="mtg-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder="Q3 Board Meeting"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <label htmlFor="mtg-date" className="text-sm font-medium text-foreground">
              Date{mayWait && " (optional)"}
            </label>
            <input id="mtg-date" type="date" required={!mayWait} value={date} onChange={(e) => setDate(e.target.value)} className={field} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="mtg-start" className="text-sm font-medium text-foreground">
              Start
            </label>
            <input id="mtg-start" type="time" required aria-invalid={backwards || undefined} aria-describedby={backwards ? "mtg-backwards" : undefined} value={start} onChange={(e) => setStart(e.target.value)} className={field} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="mtg-end" className="text-sm font-medium text-foreground">
              End
            </label>
            <input id="mtg-end" type="time" required aria-invalid={backwards || undefined} aria-describedby={backwards ? "mtg-backwards" : undefined} value={end} onChange={(e) => setEnd(e.target.value)} className={field} />
          </div>
        </div>

        {backwards && <p id="mtg-backwards" role="alert" className="text-sm text-danger-emphasis">It ends before it starts.</p>}
        {companyTime && <p role="status" className="text-sm text-muted-foreground">This is your device’s time. For the company it starts at {companyTime}.</p>}
        {!editing && date !== "" && date < todayInput() && <p role="status" className="text-sm text-muted-foreground">That day has passed.</p>}

        <div className="space-y-1.5">
          <label htmlFor="mtg-loc" className="text-sm font-medium text-foreground">
            Location (optional)
          </label>
          <Input id="mtg-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Zoom, or a room" />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="mtg-status" className="text-sm font-medium text-foreground">
            Status
          </label>
          <select id="mtg-status" value={status} onChange={(e) => setStatus(e.target.value as MeetingStatus)} className={field}>
            {statuses.map((s) => <option key={s} value={s}>{MEETING_STATUS_LABEL[s]}</option>)}
          </select>
        </div>
      </form>
    </Dialog>
  );
}
