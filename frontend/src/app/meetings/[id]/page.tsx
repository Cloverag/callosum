"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCanEdit } from "@/components/session-gate";
import { DecisionBadge } from "@/components/decision-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { FieldValue } from "@/components/ui/field-value";
import { Skeleton } from "@/components/vendor/skeleton";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { Monogram } from "@/components/ui/monogram";
import { PageHeader } from "@/components/ui/page-header";
import { RecordText } from "@/components/ui/record-text";
import { Stances } from "@/components/stances";
import { boardMembersApi } from "@/lib/board-members";
import { commitmentState, commitmentsApi } from "@/lib/commitments";
import { graphApi, unrecorded } from "@/lib/graph";
import { onSaved } from "@/lib/saved";
import { useMemory } from "@/lib/use-memory";
import { Unrecorded, countLeftOut } from "@/components/unrecorded";
import { agendaApi, type AgendaItem } from "@/lib/agenda";
import { formatDayFull, formatTime, startOfDay } from "@/lib/calendar";
import { documentsApi } from "@/lib/documents";
import { WHO_SEES } from "@/app/documents/who-sees";
import { decisionsApi } from "@/lib/decisions";
import { notesApi } from "@/lib/notes";
import { SaveFailed } from "@/components/ui/save-failed";
import { loadFailedText } from "@/lib/error-text";
import { withheld as withheldState } from "@/lib/field-state";
import type { ApiError } from "@/lib/http";
import { meetingState, isPast, isScheduled, meetingsApi, type Meeting } from "@/lib/meetings";
import { MINUTES_STATUS_LABEL, MINUTES_STATUS_TONE, minutesApi } from "@/lib/minutes";
import { packsApi, resolveItems } from "@/lib/packs";
import { RESOLUTION_STATUS_LABEL, RESOLUTION_STATUS_TONE, resolutionsApi } from "@/lib/resolutions";
import { MaterialList } from "../material-list";
import { FromTheRecord, SinceLastMeeting } from "../../prepare/since-last-meeting";
import { Attendance, wasHeld } from "./attendance";
import { cn, formatDay } from "@/lib/utils";
import { NOTES_LINE, NotesPanel } from "../../notes/notes-panel";

type Read<T> = { data?: T; error?: ApiError };
type PackRow = ReturnType<typeof resolveItems>[number];

/** The pack the board was sent: the newest published version, not a draft that would replace it. */
async function readPack(meetingId: string) {
  const [packs, documents] = await Promise.all([
    packsApi.list({ meeting_id: meetingId, status: "published" }),
    documentsApi.list({ published_in_meeting: meetingId }),
  ]);
  const pack = packs.reduce<(typeof packs)[number] | null>((a, b) => (a && a.version_no > b.version_no ? a : b), null);
  return { pack, rows: pack ? resolveItems(pack.items, documents) : [] };
}

/** Each part of the page loads, and fails, on its own: one bad answer must not stop a meeting. */
function useRead<T>(read: (meetingId: string) => Promise<T>, meetingId: string): Read<T> {
  const [state, setState] = useState<Read<T>>({});
  useEffect(() => {
    let live = true;
    const load = () => void read(meetingId).then(
      (data) => live && setState({ data }),
      (e) => live && setState({ error: asApiError(e) }),
    );
    load();
    const stop = onSaved(load);
    return () => {
      live = false;
      stop();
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
  // The parts below appear once the meeting is known, and need only its id: their reads start with it.
  useEffect(() => {
    void Promise.allSettled([
      agendaApi.list(id), readPack(id), readRecorded(id), graphApi.get(), packsApi.review(id),
      notesApi.list(id), meetingsApi.material(id), boardMembersApi.list(),
      meetingsApi.attendees(id), boardMembersApi.list({ active: "all" }), readResolutions(id),
    ]);
  }, [id]);
  const [changed, setChanged] = useState<Meeting | null>(null);
  const [recorded, setRecorded] = useState(0);
  const meeting = changed ?? loaded.data;
  const canEdit = useCanEdit();
  // Until the day itself, the thing to do with a meeting is to get ready for it.
  const mayPrepare = canEdit && !!meeting && (meeting.status === "draft" || (meeting.status === "scheduled" && isScheduled(meeting) && startOfDay(new Date(meeting.scheduled_start)) > new Date()));

  const over = meeting?.status === "completed" || meeting?.status === "cancelled";
  /** Its day has gone by and nobody closed it. What came out of it matters more now than what was planned. */
  const past = !!meeting && isPast(meeting);

  // An address that is no meeting's id is refused rather than not found, and means the same here.
  if (!meeting) {
    return (
      <div className="page">
        {loaded.error && loaded.error.status !== 422 ? (
          <LoadFailed what="This meeting" error={loaded.error} />
        ) : meeting === null || loaded.error ? (
          <>
            <PageHeader title="Meeting not found" description="The link may be wrong, or the meeting was removed." />
            <Link href="/meetings" className={buttonVariants({ variant: "secondary", className: "mt-6" })}>See all meetings</Link>
          </>
        ) : (
          <ListLoading what="the meeting" />
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        below
        title={meeting.title}
        description={
          isScheduled(meeting)
            ? `${formatDayFull(new Date(meeting.scheduled_start))}, ${new Date(meeting.scheduled_start).getFullYear()}, ${formatTime(meeting.scheduled_start)} – ${formatTime(meeting.scheduled_end)}${meeting.location ? `, ${meeting.location}` : ""}`
            : "Not scheduled"
        }
        actions={
          <>
            <span role="status">
              <Badge tone={meetingState(meeting).tone}>{meetingState(meeting).label}</Badge>
            </span>
            {mayPrepare && <Link href={`/prepare?meeting=${meeting.id}`} className={buttonVariants()}>Prepare meeting</Link>}
            <StatusControl meeting={meeting} quiet={mayPrepare} onChange={setChanged} />
          </>
        }
      />

      {/* Before and during: what is on the table, and beside it what is still owed. Afterwards: what came out of it, first. */}
      {over ? (
        <>
          <Card className="mt-8"><Recorded key={`r${recorded}`} meeting={meeting} /></Card>
          <Card className="mt-6"><LedTo key={`l${recorded}`} meetingId={id} /></Card>
          <Card className="mt-6"><AgendaAndPack meetingId={id} /></Card>
        </>
      ) : (
        <>
          {past && <Card className="mt-8"><Recorded key={recorded} meeting={meeting} /></Card>}
          <ChangedSince meetingId={id} />
          <Card className={cn("@container", past ? "mt-6" : "mt-8")}>
            <div className="grid divide-y divide-border @4xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)] @4xl:divide-x @4xl:divide-y-0">
              <AgendaAndPack meetingId={id} />
              {/* Read again when a suggestion is approved: it may have been an action. */}
              <OpenActions key={recorded} meetingId={id} />
            </div>
          </Card>
          {!past && <Card className="mt-6"><Recorded key={recorded} meeting={meeting} /></Card>}
        </>
      )}

      {wasHeld(meeting) && <Attendance meetingId={id} />}

      <div className="mt-10">
        <NotesPanel
          meeting={meeting}
          onRecorded={() => setRecorded((n) => n + 1)}
          heading={(addNotes) => (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Notes</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {NOTES_LINE(canEdit)}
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

/** The moves of a meeting. None can be undone, so each says first what it closes. */
const MOVES = {
  draft: {
    to: "scheduled",
    label: "Schedule meeting",
    warning: "Its date is set from then on, and it can be started. Meridian tells nobody about it.",
  },
  scheduled: {
    to: "in_progress",
    label: "Start meeting",
    warning: "The agenda and the board pack are locked once the meeting starts. You cannot undo this.",
  },
  // Its day has gone by and nobody closed it. Nobody starts a meeting weeks late.
  past: {
    to: "completed",
    label: "Close meeting",
    warning:
      "No more notes or decisions can be added once it is closed, so add what was decided first. You cannot undo this.",
  },
  in_progress: {
    to: "completed",
    label: "End meeting",
    warning:
      "No more notes or decisions can be added once the meeting ends, so add your notes and review the suggestions first. You cannot undo this.",
  },
  cancelled: {
    to: "cancelled",
    label: "Cancel meeting",
    warning: "What is on record for it stays, and nothing can be added to it any more. Meridian tells nobody about it. You cannot undo this.",
  },
} as const;
type Move = (typeof MOVES)[keyof typeof MOVES];

function StatusControl({ meeting, quiet, onChange }: { meeting: Meeting; /** Something else comes first today. */ quiet: boolean; onChange: (m: Meeting) => void }) {
  const canEdit = useCanEdit();
  // The move being asked about, kept while the dialog closes: once a meeting has started, the
  // same dialog must not turn into "End meeting?" under a second click.
  const [asked, setAsked] = useState<Move | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ReactNode>(null);
  const move: Move | null = isPast(meeting) ? MOVES.past
    : meeting.status === "scheduled" || meeting.status === "in_progress" || (meeting.status === "draft" && isScheduled(meeting)) ? MOVES[meeting.status] : null;
  // Started or ended days early by a wrong click, it would stand on the record with a day that has not come.
  const early = asked && asked.to !== "scheduled" && asked.to !== "cancelled" && isScheduled(meeting) && startOfDay(new Date(meeting.scheduled_start)) > new Date()
    ? `It is planned for ${formatDayFull(new Date(meeting.scheduled_start))}, which has not come yet. ` : "";
  const mayCancel = meeting.status !== "completed" && meeting.status !== "cancelled";
  if (!canEdit || !mayCancel) return null;

  async function confirm() {
    if (!asked || !asking) return;
    setBusy(true);
    setFailed(null);
    try {
      // The record has every meeting start before it ends.
      const from = asked === MOVES.past && meeting.status === "scheduled" ? await meetingsApi.transition(meeting.id, "in_progress", meeting.version) : meeting;
      onChange(await meetingsApi.transition(meeting.id, asked.to, from.version));
      setAsking(false);
    } catch (e) {
      const error = asApiError(e);
      // Somebody changed the meeting since: show theirs, and let the reader decide again.
      const theirs = error.isStale ? await meetingsApi.get(meeting.id).catch(() => null) : null;
      if (theirs) onChange(theirs);
      if (theirs && theirs.status !== meeting.status) setAsking(false);
      else setFailed(theirs ? "Someone else changed this meeting. This page now shows their version." : <SaveFailed error={error} />);
    } finally {
      setBusy(false);
    }
  }

  const ask = (to: Move) => {
    setAsked(to);
    setAsking(true);
  };
  const close = () => {
    setAsking(false);
    setFailed(null);
  };

  return (
    <>
      <Button variant="ghost" onClick={() => ask(MOVES.cancelled)}>{MOVES.cancelled.label}</Button>
      {/* While the meeting runs, the main thing to do is take notes. */}
      {move && <Button variant={meeting.status === "scheduled" && !quiet ? "primary" : "secondary"} onClick={() => ask(move)}>{move.label}</Button>}
      <Dialog
        open={asking}
        onClose={close}
        title={`${asked?.label}?`}
        description={asked && early + asked.warning}
        failed={failed}
        footer={
          <>
            <DialogCancel>{asked?.to === "cancelled" ? "Keep the meeting" : undefined}</DialogCancel>
            <Button variant={asked?.to === "cancelled" ? "danger" : "primary"} onClick={confirm} loading={busy}>
              {asked?.label}
            </Button>
          </>
        }
      >
        {asked?.to === "completed" && asking && <ToRecord meeting={meeting} onRecord={close} />}
      </Dialog>
    </>
  );
}

/** Closing a meeting shuts out its decisions, so what nobody recorded is named first. */
function ToRecord({ meeting, onRecord }: { meeting: Meeting; onRecord: () => void }) {
  const memory = useMemory() ?? null;
  const { data } = useRead(readRecorded, meeting.id);
  if (!data) return null;
  const left = { ...unrecorded(memory, meeting.title, data[0].map((d) => d.title), []), work: [] };
  const named = countLeftOut(left);
  return named && (
    <div className="rounded-(--radius-card) bg-warning-subtle px-4 pt-3">
      <p className="text-sm font-semibold text-warning-emphasis">Its documents name {named} that nobody recorded:</p>
      <Unrecorded left={left} onRecord={onRecord} />
    </div>
  );
}

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 pt-5">
      <h2 id={id} className="px-5 text-lg font-semibold text-foreground sm:px-6">{title}</h2>
      {children}
    </section>
  );
}

/** Text on the sheet, in line with the entries. */
const inset = "px-5 pt-3 pb-5 text-sm text-muted-foreground sm:px-6";

/** A part that is still on its way, as tall as a short list. */
const Reading = ({ what }: { what: string }) => (
  <div role="status" className="px-5 pt-4 pb-6 sm:px-6">
    <span className="sr-only">Loading {what}…</span>
    <Skeleton className="h-4 w-2/5" />
    <Skeleton className="mt-3 h-3 w-3/5" />
  </div>
);

function Failed({ what, error }: { what: string; error: ApiError }) {
  return <p role="alert" className={cn(inset, "text-foreground")}>{loadFailedText(what, error)}</p>;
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
        <Reading what="the agenda" />
      ) : agenda.data.length === 0 ? (
        <p className={inset}>This meeting has no agenda.</p>
      ) : (
        <ol className="divide-y divide-border">
          {agenda.data.map((item) => (
            <li key={item.id}>
              <Entry
                className="py-4"
                margin={
                  <>
                    <span>Item {item.position}</span>
                    {item.duration_minutes !== null && <span>{item.duration_minutes} min</span>}
                    {item.presenter && <span className="break-words">{item.presenter}</span>}
                  </>
                }
              >
                <p className="font-semibold break-words text-foreground">{item.title}</p>
                {item.description && <p className="mt-1 text-sm break-words text-muted-foreground">{item.description}</p>}
                <Documents rows={rows.filter((r) => r.item.agenda_item_id === item.id)} />
              </Entry>
            </li>
          ))}
        </ol>
      )}

      <div className="border-t border-border">
        {read.error ? (
          <Failed what="The board pack" error={read.error} />
        ) : !read.data ? (
          <Reading what="the board pack" />
        ) : !pack ? (
          <p className={inset}>No board pack has been published for this meeting.</p>
        ) : (
          <div className={cn(inset, "pt-4")}>
            <h3 className="font-semibold break-words text-foreground">
              {pack.title} · version {pack.version_no}
            </h3>
            <Documents rows={others} />
            {others.length === 0 && pack.withheld_items === 0 && (
              <p className="mt-1">{rows.length > 0 ? "Every document is listed under its agenda item." : "This pack has no documents."}</p>
            )}
            <Withheld count={pack.withheld_items} one="document is" many="documents are" />
          </div>
        )}
      </div>
      <div className={cn(inset, "border-t border-border pt-4")}>
        <h3 className="font-semibold text-foreground">Other material</h3>
        <MaterialList meetingId={meetingId} besides={new Set(rows.map((r) => r.item.document_id))} />
      </div>
    </Panel>
  );
}

function Documents({ rows }: { rows: PackRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1.5 text-sm">
      {rows.map(({ item, document }) => (
        <li key={item.id} className="break-words text-foreground">
          {document ? <DocumentLink id={document.id}>{document.title}</DocumentLink> : "Document not found"}
          {document && <p className="text-xs text-muted-foreground">{WHO_SEES[document.sensitivity]}</p>}
          {item.note && <p className="text-muted-foreground">{item.note}</p>}
        </li>
      ))}
    </ul>
  );
}

const readRecorded = (meetingId: string) =>
  Promise.all([decisionsApi.list({ meeting_id: meetingId }), minutesApi.list({ meeting_id: meetingId })]);
const readResolutions = (meetingId: string) => resolutionsApi.list({ meeting_id: meetingId });
/** Every commitment's title, and only when memory names work here: one recorded elsewhere counts. Unread, no work is named. */
const readTitles = (wanted: string) =>
  wanted ? commitmentsApi.brief().then((all) => all.map((c) => c.title), () => null) : Promise.resolve(null);

/** What came out of the meeting: each decision, who stood where, and the minutes in force. */
function Recorded({ meeting }: { meeting: Meeting }) {
  const { data, error } = useRead(readRecorded, meeting.id);
  const canEdit = useCanEdit();
  const read = useMemory();
  const memory = read ?? null;
  const [decisions, versions] = data ?? [[], []];
  const resolutions = useRead(readResolutions, meeting.id);
  const ours = resolutions.data;
  const taken = decisions.map((d) => d.title);
  const { data: titles } = useRead(readTitles, data && unrecorded(memory, meeting.title, taken, []).work.length ? "yes" : "");
  // Unread commitments could make recorded work look forgotten, so then no work is named.
  const all = unrecorded(memory, meeting.title, taken, titles ?? []);
  const left = titles ? all : { ...all, work: [] };
  const named = countLeftOut(left);
  const from = new Set(memory?.edges.filter((e) => e.relation === "MADE_IN" && e.targetLabel.toLowerCase() === meeting.title.toLowerCase()).map((e) => e.documentId));
  const sources = memory?.documents.filter((d) => from.has(d.id)) ?? [];
  // The newest version that is final, or the draft if none is yet.
  const newest = [...versions].sort((a, b) => b.version_no - a.version_no);
  const minutes = newest.find((m) => m.status === "final") ?? newest[0];

  return (
    <Panel id="recorded-heading" title="Decisions and minutes">
      {error ? (
        <Failed what="Decisions and minutes" error={error} />
      ) : !data ? (
        <Reading what="decisions and minutes" />
      ) : (
        <>
          {decisions.length === 0 ? (
            <p className={inset}>{canEdit ? "No decision is recorded for this meeting." : "No decision that you can read is recorded for this meeting."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {decisions.map((d) => (
                <li key={d.id}>
                  <Entry className="py-4" margin={<DecisionBadge decision={d} memory={read} />}>
                    <Link href={`/decisions/${d.id}`} className="font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{d.title}</Link>
                    {d.rationale && <RecordText className="mt-1">{d.rationale}</RecordText>}
                    <Stances decision={d} memory={memory} />
                  </Entry>
                </li>
              ))}
            </ul>
          )}
          <section aria-labelledby="resolutions-heading" className="border-t border-border">
            <h3 id="resolutions-heading" className="px-5 pt-4 text-sm font-semibold text-foreground sm:px-6">Resolutions</h3>
            {resolutions.error ? (
              <Failed what="Resolutions" error={resolutions.error} />
            ) : !ours ? (
              <Reading what="resolutions" />
            ) : ours.length === 0 ? (
              <p className={inset}>{canEdit ? "No resolution is recorded for these decisions." : "No resolution that you can read is recorded for these decisions."}</p>
            ) : (
              <ul className="divide-y divide-border">
                {ours.map((r) => (
                  <li key={r.id}>
                    <Entry className="py-4" margin={<Badge tone={RESOLUTION_STATUS_TONE[r.status]}>{RESOLUTION_STATUS_LABEL[r.status]}</Badge>}>
                      <Link href={`/resolutions#${r.id}`} className="font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{r.title}</Link>
                    </Entry>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {named && (
            <div className="border-t border-border px-5 pt-4 pb-2 sm:px-6">
              <h3 className="text-sm font-semibold text-foreground">Not recorded yet: {named} in its documents</h3>
              <Unrecorded left={left} closed={meeting.status === "completed" || meeting.status === "cancelled"} />
            </div>
          )}
          {sources.length > 0 && (
            <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground sm:px-6">
              Only what somebody approved or recorded is shown here. The documents may hold more:{" "}
              {sources.map((d, i) => <Fragment key={d.id}>{i > 0 && ", "}<DocumentLink id={d.id}>{d.title}</DocumentLink></Fragment>)}.
            </p>
          )}
          <div className="border-t border-border">
            {minutes ? (
              <Entry className="py-4" margin={<Badge tone={MINUTES_STATUS_TONE[minutes.status]}>{MINUTES_STATUS_LABEL[minutes.status]}</Badge>}>
                <h3 className="font-semibold text-foreground">Minutes, version {minutes.version_no}</h3>
                <RecordText className="mt-1">{minutes.body}</RecordText>
              </Entry>
            ) : (
              <p className={cn(inset, "pt-4")}>No minutes are written for this meeting.</p>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

const readLedTo = async (meetingId: string) => {
  const [commitments, members] = await Promise.all([commitmentsApi.brief({ meeting_id: meetingId }), boardMembersApi.list({ active: "all" })]);
  return commitments.map((c) => ({ ...c, owner: members.find((m) => m.id === c.owner_board_member_id)?.full_name }));
};

/** What a finished meeting set in motion, done or not. The open work of other meetings is not its business. */
function LedTo({ meetingId }: { meetingId: string }) {
  const canEdit = useCanEdit();
  const { data, error } = useRead(readLedTo, meetingId);
  return (
    <Panel id="actions-heading" title="What it led to">
      {error ? (
        <Failed what="Commitments" error={error} />
      ) : !data ? (
        <Reading what="commitments" />
      ) : data.length === 0 ? (
        <p className={inset}>{canEdit ? "No commitment on record comes from its decisions." : "No commitment that you can read comes from its decisions."}</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.map((c) => (
            <li key={c.id}>
              <Entry className="py-4" margin={<><Badge tone={commitmentState(c).tone}>{commitmentState(c).label}</Badge>{c.due_date && <span>Due {formatDay(c.due_date)}</span>}</>}>
                <div className="flex items-center gap-3">
                  {c.owner && <Monogram name={c.owner} />}
                  <div className="min-w-0">
                    <Link href={`/commitments#${c.id}`} className="font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{c.title}</Link>
                    {c.owner && <p className="text-sm text-muted-foreground">{c.owner}</p>}
                  </div>
                </div>
              </Entry>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Nothing until it is known: a failed read is already said under "Every open commitment". */
function ChangedSince({ meetingId }: { meetingId: string }) {
  const { data } = useRead(packsApi.review, meetingId);
  return data ? <SinceLastMeeting review={data} /> : null;
}

function OpenActions({ meetingId }: { meetingId: string }) {
  const { data, error } = useRead(packsApi.review, meetingId);
  // Overdue first; the sort is stable, so the server's order holds within each group.
  const open = [...(data?.open_commitments ?? [])].sort((a, b) => Number(b.overdue) - Number(a.overdue));

  return (
    <Panel id="actions-heading" title="Every open commitment">
      <p className="px-5 pt-1 text-sm text-muted-foreground sm:px-6">From all meetings, for the board to follow up.</p>
      {error ? (
        <Failed what="Open actions" error={error} />
      ) : !data ? (
        <Reading what="open commitments" />
      ) : (
        <div className={inset}>
          {open.length > 0 && <ul className="space-y-4">
            {open.map((c) => (
              <li key={c.id} className="flex gap-3">
                {c.owner_name && <Monogram name={c.owner_name} />}
                <div className="min-w-0">
                <p><Link href={`/commitments#${c.id}`} className="break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{c.title}</Link></p>
                <p className="mt-0.5 text-xs">
                  {c.owner_name ?? "Owner not in the visible directory"}
                  {" · "}
                  {c.due_date ? (
                    <span className={c.overdue ? "font-medium text-danger-emphasis" : undefined}>
                      Due {formatDay(c.due_date)}{c.overdue && ", overdue"}
                    </span>
                  ) : (
                    "No due date"
                  )}
                </p>
                <FromTheRecord commitment={c} />
                </div>
              </li>
            ))}
          </ul>}
          {open.length === 0 && data.open_commitments_withheld === 0 && <p>No open actions.</p>}
          <Withheld count={data.open_commitments_withheld} one="open action is" many="open actions are" />
        </div>
      )}
    </Panel>
  );
}

/** ADR-018: this page claims to be the whole meeting, so what is hidden is counted, and only counted. */
function Withheld({ count, one, many }: { count: number; one: string; many: string }) {
  if (count === 0) return null;
  return (
    <p className="mt-3">
      <FieldValue state={withheldState<number>(count)} />{" "}
      <span>{count === 1 ? one : many} above your clearance.</span>
    </p>
  );
}
