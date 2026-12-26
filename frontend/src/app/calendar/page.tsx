"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useFilter } from "@/lib/use-filter";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { StatusFilter } from "@/components/ui/status-filter";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  addDays,
  addMonths,
  dayKey,
  formatDayFull,
  formatMonthYear,
  isSameDay,
  isSameMonth,
  isToday,
  monthGrid,
  startOfDay,
  startOfWeek,
  weekDays,
} from "@/lib/calendar";
import {
  scheduledOnly,
  type ScheduledMeeting,
  meetingStanding,
  meetingsApi,
  MEETING_STATUSES,
  MEETING_STATUS_TONE,
  MEETING_STATUS_LABEL,
  type Meeting,
  type MeetingStanding,
} from "@/lib/meetings";
import { MonthView } from "./month-view";
import { WeekView } from "./week-view";
import { DayView } from "./day-view";
import { MeetingDetail } from "./meeting-detail";
import { MeetingForm } from "./meeting-form";
import { useSaved } from "@/lib/saved";

type View = "month" | "week" | "day";
const VIEWS: View[] = ["month", "week", "day"];

const STANDINGS: MeetingStanding[] = [...MEETING_STATUSES, "past"];

export default function CalendarPage() {
  const canEdit = useCanEdit();
  const [view, setView] = useState<View>("month");
  const [cursor, setCursor] = useState(() => new Date());
  // Today and its wording depend on the reader's clock and language, which the server does not know.
  const inBrowser = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [selected, setSelected] = useState<Meeting | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [formDate, setFormDate] = useState<Date | null>(null);
  const [query, setQuery] = useState("");
  const [statuses, setStatuses] = useFilter(STANDINGS);
  const [focusedDate, setFocusedDate] = useState<Date>(() => startOfDay(new Date()));

  const load = useCallback(() => {
    meetingsApi.list()
      .then((ms) => {
        setMeetings(ms);
        setError(null);
      })
      .catch((e) => setError(asApiError(e)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useSaved(load);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (meetings ?? []).filter((m) => {
      const matchesQuery =
        !q || m.title.toLowerCase().includes(q) || (m.location?.toLowerCase().includes(q) ?? false);
      const matchesStatus = statuses.size === 0 || statuses.has(meetingStanding(m));
      return matchesQuery && matchesStatus;
    });
  }, [meetings, query, statuses]);

  const byDay = useMemo(() => {
    // A meeting with no date has no day to sit in. The Meetings page lists it.
    const map = new Map<string, ScheduledMeeting[]>();
    for (const m of scheduledOnly(filtered)) {
      const k = dayKey(new Date(m.scheduled_start));
      const list = map.get(k);
      if (list) list.push(m);
      else map.set(k, [m]);
    }
    return map;
  }, [filtered]);

  const counts = useMemo(() => {
    const c = new Map<MeetingStanding, number>();
    for (const m of meetings ?? []) c.set(meetingStanding(m), (c.get(meetingStanding(m)) ?? 0) + 1);
    return c;
  }, [meetings]);

  const next = scheduledOnly(meetings ?? [])
    .filter((m) => new Date(m.scheduled_start) >= startOfDay(new Date()) && m.status !== "cancelled" && m.status !== "completed")
    .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))[0];
  const showGrid = meetings !== null && !error;
  const filtersActive = query.trim() !== "" || statuses.size > 0;

  const shift = (dir: number) =>
    setCursor((c) => (view === "month" ? addMonths(c, dir) : addDays(c, view === "week" ? dir * 7 : dir)));

  const label = useMemo(() => {
    if (!inBrowser) return "";
    if (view === "month") return formatMonthYear(cursor);
    if (view === "day") return formatDayFull(cursor);
    const d = weekDays(cursor);
    const fmt = (x: Date) => x.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return `${fmt(d[0])} – ${fmt(d[6])}`;
  }, [view, cursor, inBrowser]);

  // The one day Tab stops on: the focused day if it is on screen, else today, else the first.
  const visibleDays = useMemo(
    () => (view === "month" ? monthGrid(cursor) : view === "week" ? weekDays(cursor) : [startOfDay(cursor)]),
    [view, cursor]
  );

  const active = useMemo(
    () =>
      visibleDays.find((d) => isSameDay(d, focusedDate)) ??
      visibleDays.find((d) => isToday(d)) ??
      visibleDays[0],
    [visibleDays, focusedDate]
  );

  // Move focus to `d`, shifting the visible period when the day falls off-grid.
  const goToDate = useCallback(
    (d: Date) => {
      const day = startOfDay(d);
      setFocusedDate(day);
      setCursor((c) => {
        if (view === "month") return isSameMonth(day, c) ? c : day;
        if (view === "week") return isSameDay(startOfWeek(day), startOfWeek(c)) ? c : day;
        return day;
      });
    },
    [view]
  );

  const newMeetingOn = useCallback((d: Date) => {
    if (!canEdit) return;
    setEditing(null);
    setFormDate(startOfDay(d));
    setFormOpen(true);
  }, [canEdit]);

  // The dots of a narrow month open their day. The button goes with the month, so focus moves on.
  const dayButton = useRef<HTMLButtonElement>(null);
  const [filtering, setFiltering] = useState(false);
  function openDay(d: Date) {
    setView("day");
    setCursor(d);
    setFocusedDate(d);
    dayButton.current?.focus();
  }

  return (
    <div className="page">
      <PageHeader
        title="Calendar"
        actions={
          canEdit && (
            <Button
              onClick={() => {
                setEditing(null);
                setFormDate(null);
                setFormOpen(true);
              }}
            >
              New meeting
            </Button>
          )
        }
      />

      {/* A month is mostly empty. This says where to look in it. */}
      <p className="mt-2 min-h-6 text-sm text-muted-foreground">
        {next && inBrowser && (
          <>Next: {next.title}, {formatDayFull(new Date(next.scheduled_start))}. <button type="button" onClick={() => goToDate(new Date(next.scheduled_start))} className="min-h-6 max-sm:min-h-11 font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Show it</button></>
        )}
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 items-center gap-1">
          <Button variant="ghost" size="sm" aria-label="Previous" className="-ml-2 px-2 max-sm:px-3" onClick={() => shift(-1)}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="sm" aria-label="Next" className="px-2 max-sm:px-3" onClick={() => shift(1)}>
            <ChevronRight />
          </Button>
          <h2 className="ml-1 min-h-7 text-lg font-semibold text-foreground">{label}</h2>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" className="sm:mr-2" onClick={() => goToDate(new Date())}>
            Today
          </Button>
          <Button variant="ghost" size="sm" className="mr-1 px-2 sm:hidden" aria-expanded={filtering || filtersActive} onClick={() => setFiltering(!filtering)}>
            Filter
          </Button>
          <div role="group" aria-label="Show a" className="flex rounded-(--radius-control) bg-surface-sunken p-1">
          {VIEWS.map((v) => (
            <Button
              key={v}
              ref={v === "day" ? dayButton : undefined}
              variant="ghost"
              size="sm"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={cn("capitalize", view === v && "bg-surface-raised text-foreground hover:bg-surface-raised")}
            >
              {v}
            </Button>
          ))}
          </div>
        </div>
      </div>

      <div className={cn("mt-3 flex flex-wrap items-center gap-2", !filtering && !filtersActive && "max-sm:hidden")}>
        <div className="w-full sm:mr-2 sm:w-52">
          <Input
            icon={<Search />}
            type="search"
            placeholder="Search meetings"
            aria-label="Search meetings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 max-sm:h-11"
          />
        </div>
        <StatusFilter statuses={STANDINGS} label={{ ...MEETING_STATUS_LABEL, past: "Not closed" }} tone={{ ...MEETING_STATUS_TONE, past: "warning" }} counts={meetings && counts} active={statuses} onChange={setStatuses} />
        {filtersActive && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery("");
              setStatuses(new Set());
            }}
          >
            Clear
          </Button>
        )}
      </div>

      <div className="mt-4">
        {/* Never an empty grid: every day of one says "no meetings", which nobody knows yet. */}
        {error && <LoadFailed what="Meetings" error={error} />}
        {!error && meetings === null && (
          <Card role="status" className="@container">
            <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">Loading meetings…</p>
            {/* As tall as the month's six rows, so the page does not move when they arrive. */}
            <div className="h-84 @xl:h-168" />
          </Card>
        )}
        {showGrid && view === "month" && (
          <MonthView
            cursor={cursor}
            byDay={byDay}
            active={active}
            onSelect={setSelected}
            onNavigate={goToDate}
            onActivate={newMeetingOn}
            onOpenDay={openDay}
          />
        )}
        {showGrid && view === "week" && (
          <WeekView
            cursor={cursor}
            byDay={byDay}
            active={active}
            onSelect={setSelected}
            onNavigate={goToDate}
            onActivate={newMeetingOn}
          />
        )}
        {showGrid && view === "day" && (
          <DayView cursor={cursor} byDay={byDay} onSelect={setSelected} onNavigate={goToDate} />
        )}
      </div>

      <MeetingDetail
        meeting={selected}
        onClose={() => setSelected(null)}
        onEdit={(m) => {
          setSelected(null);
          setEditing(m);
          setFormOpen(true);
        }}
      />
      <MeetingForm
        open={formOpen}
        editing={editing}
        defaultDate={formDate}
        onClose={() => setFormOpen(false)}
        onSaved={load}
      />
    </div>
  );
}
