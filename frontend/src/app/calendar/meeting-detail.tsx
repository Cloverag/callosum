"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { agendaApi, type AgendaItem } from "@/lib/agenda";
import { asApiError } from "@/components/ui/load-failed";
import { loadFailedText } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { Badge } from "@/components/ui/badge";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { formatDayFull, formatTime } from "@/lib/calendar";
import { MEETING_STATUS_LABEL, MEETING_STATUS_TONE, isScheduled, type Meeting } from "@/lib/meetings";

export function MeetingDetail({
  meeting,
  onClose,
  onEdit,
}: {
  meeting: Meeting | null;
  onClose: () => void;
  onEdit: (m: Meeting) => void;
}) {
  const canEdit = useCanEdit();
  const [loaded, setLoaded] = useState<{ meetingId: string; items: AgendaItem[]; error?: ApiError } | null>(null);

  useEffect(() => {
    if (!meeting) return;
    let stale = false;
    agendaApi
      .list(meeting.id)
      .then((items) => !stale && setLoaded({ meetingId: meeting.id, items }))
      // Said in place, so the rest of the dialog still carries the meeting's own details.
      .catch((e) => !stale && setLoaded({ meetingId: meeting.id, items: [], error: asApiError(e) }));
    return () => {
      stale = true;
    };
  }, [meeting]);

  // Checked here and not cleared in the effect, so one meeting's agenda never shows under another's title.
  const current = loaded && meeting && loaded.meetingId === meeting.id ? loaded : null;

  return (
    <Dialog
      open={!!meeting}
      onClose={onClose}
      title={meeting?.title ?? ""}
      description={
        meeting && (
          <>
            <p>
              {isScheduled(meeting)
                ? `${formatDayFull(new Date(meeting.scheduled_start))}, ${formatTime(meeting.scheduled_start)} – ${formatTime(meeting.scheduled_end)}`
                : "Not scheduled"}
            </p>
            {meeting.location && <p className="break-words">{meeting.location}</p>}
            <Badge className="mt-2" tone={MEETING_STATUS_TONE[meeting.status]}>{MEETING_STATUS_LABEL[meeting.status]}</Badge>
          </>
        )
      }
      footer={
        meeting && (
          <>
            <Button variant="ghost" onClick={onClose}>Close</Button>
            {canEdit && <Button variant="secondary" onClick={() => onEdit(meeting)}>Edit</Button>}
          </>
        )
      }
    >
      {meeting && (
        <div className="text-sm text-muted-foreground">
          <h3 className="font-semibold text-foreground">Agenda</h3>
          {!current ? (
            <p role="status" className="mt-2">Loading agenda…</p>
          ) : current.error ? (
            <p role="alert" className="mt-2">{loadFailedText("The agenda", current.error)}</p>
          ) : current.items.length === 0 ? (
            <p className="mt-2">No agenda items yet.</p>
          ) : (
            <ol className="mt-1 divide-y divide-border">
              {current.items.map((item) => (
                <li key={item.id} className="flex gap-3 py-2">
                  <span>{item.position}</span>
                  <div className="min-w-0">
                    <p className="break-words text-foreground">{item.title}</p>
                    <p className="text-xs">
                      {[item.presenter, item.duration_minutes === null ? "Untimed" : `${item.duration_minutes} min`].filter(Boolean).join(", ")}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Dialog>
  );
}
