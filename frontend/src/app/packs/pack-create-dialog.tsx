"use client";

import { useState } from "react";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";
import { PACK_LOCKED_MEETING_STATUSES, packsApi, type BoardPack } from "@/lib/packs";
import type { Meeting } from "@/lib/meetings";

const label = "text-sm font-medium text-foreground";

/**
 * Starts a draft pack for a meeting that has not begun, or, given `supersedes`, the next version
 * of a published one. No meeting is guessed: a default would file the pack against
 * whichever happened to sort first.
 */
export function PackCreateDialog({
  meetings,
  meeting,
  supersedes,
  onCreated,
  onClose,
}: {
  meetings: Meeting[];
  /** Set on a page that is about one meeting already. It is filled in, and can still be changed. */
  meeting?: Meeting;
  supersedes?: BoardPack;
  onCreated: (created: BoardPack, superseded: BoardPack | null) => void;
  onClose: () => void;
}) {
  const [meetingId, setMeetingId] = useState(supersedes?.meeting_id ?? meeting?.id ?? "");
  const [title, setTitle] = useState(supersedes?.title ?? (meeting ? `${meeting.title} pack` : ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const offered = meetings.filter((m) => !PACK_LOCKED_MEETING_STATUSES.has(m.status));
  const ready = meetingId !== "" && title.trim() !== "";

  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      if (supersedes) {
        const out = await packsApi.supersede(supersedes.id, {
          new_title: title.trim(),
          expected_version: supersedes.version,
        });
        onCreated(out.replacement, out.superseded);
      } else {
        onCreated(await packsApi.create({ meeting_id: meetingId, title: title.trim() }), null);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "network", "Could not reach the server."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      needed={[...(meetingId === "" ? ["meeting"] : []), ...(title.trim() === "" ? ["title"] : [])]}
      onClose={onClose}
      title={supersedes ? `New version: ${supersedes.version_no + 1}` : "New pack"}
      description={
        supersedes
          ? `It starts as a draft with version ${supersedes.version_no}’s documents. Version ${supersedes.version_no} stays on record as published.`
          : "It starts as a draft. You add the meeting’s documents next."
      }
      footer={
        <>
          <DialogCancel />
          <Button onClick={submit} disabled={!ready} loading={busy}>
            {supersedes ? "Create draft" : "Create pack"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!supersedes && (
          <div className="flex flex-col gap-1.5">
            <label className={label} htmlFor="pack-meeting">
              Meeting
            </label>
            <select
              id="pack-meeting"
              className={cn(
                "h-10 w-full rounded-(--radius-control) border border-field bg-surface-raised px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                meetingId === "" && "text-muted-foreground",
              )}
              value={meetingId}
              onChange={(e) => setMeetingId(e.target.value)}
            >
              <option value="">Choose a meeting…</option>
              {offered.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">Only meetings that have not started. A pack is read before the meeting.</p>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label className={label} htmlFor="pack-title">
            Title
          </label>
          <Input id="pack-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger-emphasis">
            {serverMessage(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
