"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { FileText, Lock, Users } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { FieldValue } from "@/components/ui/field-value";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { agendaApi, type AgendaItem } from "@/lib/agenda";
import { formatDayFull, formatTime } from "@/lib/calendar";
import { SENSITIVITY_LABEL, documentsApi } from "@/lib/documents";
import { loadFailedText, serverMessage } from "@/lib/error-text";
import { withheld as withheldState } from "@/lib/field-state";
import type { ApiError } from "@/lib/http";
import { MEETING_STATUS_LABEL, MEETING_STATUS_TONE, isScheduled, meetingsApi, type Meeting } from "@/lib/meetings";
import { packsApi, resolveItems } from "@/lib/packs";
import { formatDay } from "@/lib/utils";
import { NotesPanel } from "../../notes/notes-panel";

type Read<T> = { data?: T; error?: ApiError };
type PackRow = ReturnType<typeof resolveItems>[number];

/** The pack the board was sent: the newest published version, not a draft that would replace it. */
async function readPack(meetingId: string) {
  const [packs, documents] = await Promise.all([
    packsApi.list({ meeting_id: meetingId, status: "published" }),
    documentsApi.list(),
  ]);
  const pack = packs.reduce<(typeof packs)[number] | null>((a, b) => (a && a.version_no > b.version_no ? a : b), null);
  return { pack, rows: pack ? resolveItems(pack.items, documents) : [] };
}

/** Each part of the page loads, and fails, on its own: one bad answer must not stop a meeting. */
function useRead<T>(read: (meetingId: string) => Promise<T>, meetingId: string): Read<T> {
  const [state, setState] = useState<Read<T>>({});
  useEffect(() => {
    let live = true;
    read(meetingId).then(
      (data) => live && setState({ data }),
      (e) => live && setState({ error: asApiError(e) }),
    );
    return () => {
      live = false;
    };
  }, [read, meetingId]);
  return state;
}

/** Everything a presenter needs while the board is in the room, on one page. */
export default function MeetingViewPage() {
  const { id } = useParams<{ id: string }>();
  return <MeetingView key={id} id={id} />;
}

function MeetingView({ id }: { id: string }) {
  const loaded = useRead(meetingsApi.get, id);
  const [changed, setChanged] = useState<Meeting | null>(null);
  const [recorded, setRecorded] = useState(0);
  const meeting = changed ?? loaded.data;

  if (!meeting) {
    return (
      <div className="p-8">
        {loaded.error ? (
          <LoadFailed what="This meeting" error={loaded.error} />
        ) : meeting === null ? (
          <Card className="p-10 text-center">
            <h1 className="text-base font-semibold text-foreground">Meeting not found</h1>
          </Card>
        ) : (
          <ListLoading what="the meeting" />
        )}
      </div>
    );
  }

  return (
    <div className="p-8">
      <PageHeader
        title={meeting.title}
        description={
          isScheduled(meeting)
            ? `${formatDayFull(new Date(meeting.scheduled_start))}, ${formatTime(meeting.scheduled_start)} – ${formatTime(meeting.scheduled_end)}${meeting.location ? ` · ${meeting.location}` : ""}`
            : "Not scheduled"
        }
        icon={<Users />}
        actions={
          <>
            <span role="status">
              <Badge tone={MEETING_STATUS_TONE[meeting.status]}>{MEETING_STATUS_LABEL[meeting.status]}</Badge>
            </span>
            <StatusControl meeting={meeting} onChange={setChanged} />
          </>
        }
      />

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <AgendaAndPack meetingId={id} />
        {/* Read again when a suggestion is approved: it may have been an action. */}
        <OpenActions key={recorded} meetingId={id} />
      </div>

      <div className="mt-8">
        <NotesPanel
          meeting={meeting}
          onRecorded={() => setRecorded((n) => n + 1)}
          heading={(addNotes) => (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Notes</h2>
                <p className="text-sm text-muted-foreground">
                  The AI suggests what to record. Nothing is recorded until you approve it.
                </p>
              </div>
              {addNotes}
            </div>
          )}
        />
      </div>
    </div>
  );
}

/** The two moves made in the room. Neither can be undone, so each says what it closes first. */
const MOVES = {
  scheduled: {
    to: "in_progress",
    label: "Start meeting",
    warning: "The agenda and the board pack are locked once the meeting starts. You cannot undo this.",
  },
  in_progress: {
    to: "completed",
    label: "End meeting",
    warning:
      "No more notes or decisions can be added once the meeting ends, so add your notes and review the suggestions first. You cannot undo this.",
  },
} as const;
type Move = (typeof MOVES)[keyof typeof MOVES];

function StatusControl({ meeting, onChange }: { meeting: Meeting; onChange: (m: Meeting) => void }) {
  const canEdit = useCanEdit();
  // The move being asked about, kept while the dialog closes: once a meeting has started, the
  // same dialog must not turn into "End meeting?" under a second click.
  const [asked, setAsked] = useState<Move | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const move: Move | null = meeting.status === "scheduled" || meeting.status === "in_progress" ? MOVES[meeting.status] : null;
  if (!canEdit || !move) return null;

  async function confirm() {
    if (!asked || !asking) return;
    setBusy(true);
    setFailed(null);
    try {
      onChange(await meetingsApi.transition(meeting.id, asked.to, meeting.version));
      setAsking(false);
    } catch (e) {
      const error = asApiError(e);
      // Somebody changed the meeting since: show theirs, and let the reader decide again.
      const theirs = error.isStale ? await meetingsApi.get(meeting.id).catch(() => null) : null;
      if (theirs) onChange(theirs);
      if (theirs && theirs.status !== meeting.status) setAsking(false);
      else setFailed(theirs ? "Someone else changed this meeting. This page now shows their version." : serverMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    setAsking(false);
    setFailed(null);
  };

  return (
    <>
      <Button
        onClick={() => {
          setAsked(move);
          setAsking(true);
        }}
      >
        {move.label}
      </Button>
      <Dialog
        open={asking}
        onClose={close}
        title={`${asked?.label}?`}
        description={asked?.warning}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={confirm} loading={busy}>
              {asked?.label}
            </Button>
          </>
        }
      >
        {failed && (
          <p role="alert" className="text-sm text-danger-emphasis">
            {failed}
          </p>
        )}
      </Dialog>
    </>
  );
}

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card role="region" aria-labelledby={id} className="p-6">
      <h2 id={id} className="text-base font-semibold text-foreground">{title}</h2>
      <div className="mt-4 space-y-4">{children}</div>
    </Card>
  );
}

function Failed({ what, error }: { what: string; error: ApiError }) {
  return <p role="alert" className="text-sm text-foreground">{loadFailedText(what, error)}</p>;
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function AgendaAndPack({ meetingId }: { meetingId: string }) {
  const agenda = useRead<AgendaItem[]>(agendaApi.list, meetingId);
  const read = useRead(readPack, meetingId);
  const rows = read.data?.rows ?? [];
  const pack = read.data?.pack;
  const onAgenda = new Set(agenda.data?.map((item) => item.id));
  const others = rows.filter(({ item }) => !item.agenda_item_id || !onAgenda.has(item.agenda_item_id));

  return (
    <Panel id="agenda-heading" title="Agenda and board pack">
      {agenda.error ? (
        <Failed what="The agenda" error={agenda.error} />
      ) : !agenda.data ? (
        <p role="status" className="text-sm text-muted-foreground">Loading the agenda…</p>
      ) : agenda.data.length === 0 ? (
        <Quiet>This meeting has no agenda.</Quiet>
      ) : (
        <ol className="space-y-4">
          {agenda.data.map((item) => (
            <li key={item.id} className="flex gap-3">
              <span className="w-5 shrink-0 text-right text-sm tabular-nums text-subtle-foreground">{item.position}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{item.title}</p>
                {(item.presenter || item.duration_minutes !== null) && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[item.presenter, item.duration_minutes !== null && `${item.duration_minutes} min`].filter(Boolean).join(" · ")}
                  </p>
                )}
                {item.description && <p className="mt-1 text-sm text-muted-foreground">{item.description}</p>}
                <Documents rows={rows.filter((r) => r.item.agenda_item_id === item.id)} />
              </div>
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-2 border-t border-border pt-4">
        {read.error ? (
          <Failed what="The board pack" error={read.error} />
        ) : !read.data ? (
          <p role="status" className="text-sm text-muted-foreground">Loading the board pack…</p>
        ) : !pack ? (
          <Quiet>No board pack has been published for this meeting.</Quiet>
        ) : (
          <>
            <h3 className="text-sm font-medium text-foreground">
              {pack.title} · version {pack.version_no}
            </h3>
            {others.length > 0 ? (
              <Documents rows={others} />
            ) : (
              pack.withheld_items === 0 && (
                <Quiet>{rows.length > 0 ? "Every document is listed under its agenda item." : "This pack has no documents."}</Quiet>
              )
            )}
            {pack.withheld_items > 0 && (
              <Withheld count={pack.withheld_items} one="document is" many="documents are" />
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Documents({ rows }: { rows: PackRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="mt-2 space-y-2">
      {rows.map(({ item, document }) => (
        <li key={item.id} className="flex gap-2 text-sm">
          <FileText className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="text-foreground">
              {document ? document.title : "Document reference could not be resolved"}
              {document && <span className="text-xs text-subtle-foreground"> · {SENSITIVITY_LABEL[document.sensitivity]}</span>}
            </p>
            {item.note && <p className="text-xs text-muted-foreground">{item.note}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function OpenActions({ meetingId }: { meetingId: string }) {
  const { data, error } = useRead(packsApi.review, meetingId);
  // Overdue first; the sort is stable, so the server's order holds within each group.
  const open = [...(data?.open_commitments ?? [])].sort((a, b) => Number(b.overdue) - Number(a.overdue));

  return (
    <Panel id="actions-heading" title="Open actions">
      {error ? (
        <Failed what="Open actions" error={error} />
      ) : !data ? (
        <p role="status" className="text-sm text-muted-foreground">Loading open actions…</p>
      ) : (
        <>
          {open.length > 0 ? (
            <ul className="space-y-3">
              {open.map((c) => (
                <li key={c.id}>
                  <p className="text-sm text-foreground">{c.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {c.owner_name ?? "Owner not in the visible directory"}
                    {" · "}
                    {c.due_date ? (
                      <span className={c.overdue ? "font-medium text-danger-emphasis" : undefined}>
                        Due {formatDay(c.due_date)}{c.overdue && ", overdue"}
                      </span>
                    ) : (
                      "No deadline set"
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            data.open_commitments_withheld === 0 && <Quiet>No open actions.</Quiet>
          )}
          {data.open_commitments_withheld > 0 && (
            <Withheld count={data.open_commitments_withheld} one="open action is" many="open actions are" />
          )}
        </>
      )}
    </Panel>
  );
}

/** ADR-018: this page claims to be the whole meeting, so what is hidden is counted, and only counted. */
function Withheld({ count, one, many }: { count: number; one: string; many: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Lock className="size-4 shrink-0" aria-hidden />
      <FieldValue state={withheldState<number>(count)} />
      <span>{count === 1 ? one : many} above your clearance.</span>
    </p>
  );
}
