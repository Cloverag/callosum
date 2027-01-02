"use client";

import { useCallback, useEffect, useState } from "react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { RecordHistory } from "@/components/record-history";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { asApiError } from "@/components/ui/load-failed";
import { Monogram } from "@/components/ui/monogram";
import { Said, useSaid } from "@/components/ui/said";
import { boardMembersApi, namedApart, type BoardMember } from "@/lib/board-members";
import { loadFailedText, serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { ATTENDANCE_LABEL, meetingsApi, type Attendance as Came, type Attendee, type Meeting } from "@/lib/meetings";

const HOW = Object.entries(ATTENDANCE_LABEL) as [Came, string][];
const how: RecordField = { name: "attendance", label: "Were they there?", kind: "select", required: true, options: HOW.map(([id, label]) => ({ id, label })) };
const guest: RecordField = { name: "guest_name", label: "Guest’s name", required: true, maxLength: 200 };

/** Nobody can have come to a meeting that has not begun. */
export const wasHeld = (m: Meeting) =>
  m.status === "in_progress" || m.status === "completed" || (m.status === "scheduled" && m.scheduled_start !== null && new Date(m.scheduled_start) <= new Date());

/** Who was there. Everyone is asked about, and nobody is put down as present without a person saying so. */
export function Attendance({ meetingId }: { meetingId: string }) {
  const canEdit = useCanEdit();
  const [data, setData] = useState<{ here: Attendee[]; members: BoardMember[] } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [writeError, setWriteError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Attendee | "guest" | "former" | null>(null);
  const [said, say] = useSaid();

  const load = useCallback(
    () =>
      Promise.all([meetingsApi.attendees(meetingId), boardMembersApi.list({ active: "all" })]).then(
        ([here, members]) => {
          setData({ here, members });
          setError(null);
        },
        (e) => setError(asApiError(e)),
      ),
    [meetingId],
  );
  useEffect(() => void load(), [load]);

  async function record(member: BoardMember, attendance: Came) {
    setBusy(member.id);
    setWriteError(null);
    try {
      await meetingsApi.recordAttendee(meetingId, { board_member_id: member.id, attendance });
      await load();
      say(`${member.full_name}: ${ATTENDANCE_LABEL[attendance].toLowerCase()}.`);
    } catch (e) {
      setWriteError(asApiError(e));
      void load(); // somebody else may have said it first
    } finally {
      setBusy(null);
    }
  }

  const called = new Map(namedApart(data?.members ?? []).map(({ id, label }) => [id, label]));
  const nameIn = (row: Attendee | BoardMember) => "full_name" in row ? (called.get(row.id) ?? row.full_name) : ((row.board_member_id && called.get(row.board_member_id)) || row.name);
  const known = new Set(data?.here.map((a) => a.board_member_id));
  const missing = data?.members.filter((m) => !known.has(m.id)) ?? [];
  const unsaid = missing.filter((m) => m.active);
  // They may have been at an old meeting. Nobody is asked about them, because most were not.
  const former = missing.filter((m) => !m.active);
  const rows = [...(data?.here ?? []), ...(canEdit ? unsaid : [])].sort((a, b) => nameIn(a).localeCompare(nameIn(b)));

  return (
    <Card className="mt-6">
      <section aria-labelledby="attendance-heading" className="px-5 pt-5 pb-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="attendance-heading" className="text-lg font-semibold text-foreground">Who was there</h2>
          {canEdit && data && (
            <div className="flex flex-wrap gap-2">
              {former.length > 0 && <Button size="sm" variant="ghost" onClick={() => setOpen("former")}>Add a former member</Button>}
              <Button size="sm" variant="secondary" onClick={() => setOpen("guest")}>Add a guest</Button>
            </div>
          )}
        </div>
        <Said>{said}</Said>
        {writeError && <p role="alert" className="mt-3 text-sm text-danger-emphasis">{serverMessage(writeError)}</p>}
        {error ? (
          <p role="alert" className="mt-3 text-sm text-foreground">{loadFailedText("Attendance", error)}</p>
        ) : !data ? (
          <p role="status" className="mt-3 text-sm text-muted-foreground">Loading attendance…</p>
        ) : (
          <>
            {/* By name, and it stays so: a row that moved up when it was settled put the next person under the same click. */}
            {rows.length > 0 && (
              <ul className="mt-3 divide-y divide-border">
                {rows.map((a) => "full_name" in a ? (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                    <Monogram name={a.full_name} />
                    <p className="min-w-0 flex-1 break-words text-foreground">{nameIn(a)}</p>
                    <div role="group" aria-label={`Was ${nameIn(a)} there?`} className="flex flex-wrap gap-2">
                      {HOW.map(([id, label]) => (
                        <Button key={id} size="sm" variant="secondary" disabled={busy !== null} onClick={() => record(a, id)}>{label}</Button>
                      ))}
                    </div>
                  </li>
                ) : (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                    <Monogram name={a.name} />
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-foreground">{nameIn(a)}{a.board_member_id === null && <span className="text-muted-foreground">, guest</span>}</p>
                      <p className="text-sm text-muted-foreground">{ATTENDANCE_LABEL[a.attendance]}</p>
                    </div>
                    {canEdit && <Button size="sm" variant="ghost" onClick={() => setOpen(a)} aria-label={`Correct: ${nameIn(a)}`}>Correct</Button>}
                    {a.version > 1 && (
                      <RecordHistory
                        key={a.version}
                        of={a.name}
                        load={() => meetingsApi.attendeeHistory(meetingId, a.id)}
                        labels={{ attendance: "Attendance", guest_name: "Name" }}
                        show={(name, value) => (name === "attendance" ? ATTENDANCE_LABEL[value as Came] : value)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!canEdit && (data.here.length === 0 || unsaid.length > 0) && (
              <p className="mt-3 text-sm text-muted-foreground">
                {data.here.length === 0 ? "Nobody has recorded who was there." : `Not recorded: ${unsaid.map(nameIn).join(", ")}.`}
              </p>
            )}
            {canEdit && data.here.length === 0 && unsaid.length === 0 && (
              <p className="mt-3 text-sm text-muted-foreground">Add the board on the People page, or a guest here.</p>
            )}
          </>
        )}
      </section>

      {open === "guest" && (
        <RecordDialog
          title="Add a guest"
          description="Someone who was invited and is not on the board."
          record={meetingId}
          fields={[guest, how]}
          onSave={async (v) => {
            await meetingsApi.recordAttendee(meetingId, { guest_name: v.guest_name!, attendance: v.attendance as Came });
            await load();
            setOpen(null);
            say("Guest added.");
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "former" && (
        <RecordDialog
          title="Add a former member"
          description="Someone who was on the board then and has left since."
          record={meetingId}
          fields={[{ name: "member", label: "Former member", kind: "select", required: true, options: namedApart(former) }, how]}
          onSave={async (v) => {
            await meetingsApi.recordAttendee(meetingId, { board_member_id: v.member!, attendance: v.attendance as Came });
            await load();
            setOpen(null);
            say("Former member added.");
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open !== null && open !== "guest" && open !== "former" && (
        <RecordDialog
          title="Correct attendance"
          description="What it said before is kept."
          about={open.name}
          record={open.id}
          correcting
          fields={[...(open.board_member_id === null ? [{ ...guest, value: open.name }] : []), { ...how, value: open.attendance }]}
          onSave={async (v, reason) => {
            await meetingsApi.correctAttendee(meetingId, open, { ...v, reason });
            await load();
            setOpen(null);
            say("Attendance corrected.");
          }}
          onStale={load}
          onClose={() => setOpen(null)}
        />
      )}
    </Card>
  );
}
