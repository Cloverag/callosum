"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { useCanEdit } from "@/components/session-gate";
import { Button, buttonVariants } from "@/components/ui/button";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";
import { formatDay } from "@/lib/utils";
import { useSaves } from "@/lib/saved";
import { useFirst } from "@/components/ui/show-first";
import { formatDayFull } from "@/lib/calendar";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE, commitmentsApi, isOverdue, todayLocal, type CommitmentBrief as Commitment } from "@/lib/commitments";
import { DECISION_STATUS_LABEL, DECISION_STATUS_TONE, decisionsApi, type DecisionBrief as Decision } from "@/lib/decisions";
import { agendaApi, type AgendaItem } from "@/lib/agenda";
import { PACK_STATUS_LABEL, PACK_STATUS_TONE, packsApi, type BoardPack, type PackReview } from "@/lib/packs";
import { FromTheRecord, SinceLastMeeting } from "./since-last-meeting";
import {
  agendaItemSource,
  nextMeetingToPrepare,
  prepReadiness,
  sourceHref,
  suggestAgenda,
  type AgendaSuggestion,
} from "@/lib/prep";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { PackCreateDialog } from "../packs/pack-create-dialog";
import { STAGES, Stages } from "./stages";
import { AgendaEditor } from "./agenda-editor";

type Loaded = {
  meeting: Meeting;
  commitments: Commitment[];
  decisions: Decision[];
  agenda: AgendaItem[];
  packs: BoardPack[];
  members: BoardMember[];
  /** `null`: it could not be read, and the page says so. */
  review: PackReview | null;
};

const link =
  "underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/**
 * The next meeting, in the order it is prepared: what is unfinished, the agenda made from it, the
 * pack. Everything here is a record somebody can open. Nothing is generated, and how ready the
 * meeting is is said in counts: a percentage would need a total that nobody has defined.
 */
export default function PreparePage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [none, setNone] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const saves = useSaves();
  useEffect(() => {
    let stale = false;

    (async () => {
      // These need no meeting, so they do not wait for it. Settled below, in order, with the rest.
      const rest = Promise.all([
        commitmentsApi.brief(),
        decisionsApi.brief(),
        // Only for the names of owners: the page stands without them.
        boardMembersApi.list({ active: "all" }).catch(() => []),
      ]);
      rest.catch(() => {}); // it can fail while the meetings are still on their way
      const all = await meetingsApi.list();
      // A meeting's own page names it. Read here, in the browser, so the page can still be built ahead of time.
      const named = new URLSearchParams(window.location.search).get("meeting");
      const meeting = all.find((m) => m.id === named && (m.status === "draft" || m.status === "scheduled")) ?? nextMeetingToPrepare(all);
      if (!meeting) {
        if (!stale) setNone(true);
        return;
      }

      const [[commitments, decisions, members], agenda, packs, review] = await Promise.all([
        rest,
        agendaApi.list(meeting.id),
        packsApi.list({ meeting_id: meeting.id }),
        packsApi.review(meeting.id).catch(() => null),
      ]);

      if (stale) return;
      setNone(false);
      setData({ meeting, commitments, decisions, agenda, packs, members, review });
    })().catch((e) => {
      if (!stale) setError(asApiError(e));
    });

    return () => {
      stale = true;
    };
  }, [saves]);

  return (
    <div className="page">
      <PageHeader
        title="Prepare"
        description={
          data
            ? `${data.meeting.title}${data.meeting.scheduled_start ? `, ${formatDayFull(new Date(data.meeting.scheduled_start))}` : ", no date yet"}`
            : undefined
        }
      />
      {error ? (
        <div className="mt-6"><LoadFailed what="Meeting preparation" error={error} /></div>
      ) : none ? (
        <div className="mt-6">
          <EmptyList title="No meeting to prepare yet.">
            Add one in the <Link href="/calendar" className="text-accent-emphasis underline underline-offset-2">calendar</Link>, and its agenda and pack are put together here.
          </EmptyList>
        </div>
      ) : data === null ? (
        <div className="mt-6"><ListLoading what="the meeting" /></div>
      ) : (
        <Preparation data={data} onPack={(pack) => setData((prev) => prev && { ...prev, packs: [...prev.packs, pack] })} onAgenda={(change) => setData((prev) => prev && { ...prev, agenda: change(prev.agenda) })} />
      )}
    </div>
  );
}

function Preparation({ data, onPack, onAgenda }: { data: Loaded; onPack: (pack: BoardPack) => void; onAgenda: (change: (agenda: AgendaItem[]) => AgendaItem[]) => void }) {
  const canEdit = useCanEdit();
  const [making, setMaking] = useState(false);
  const { meeting, commitments, decisions, agenda, packs, members, review } = data;
  const today = todayLocal();
  const unfinished = suggestAgenda(commitments, decisions, [], today, review?.changed_commitments);
  const [shown, more] = useFirst(unfinished);
  const notOnAgenda = new Set(suggestAgenda(commitments, decisions, agenda, today).map((s) => s.id));
  const readable = packs.find((p) => p.status === "published");
  const ready = prepReadiness(agenda, packs, commitments, decisions, today);

  /** Throws when it is refused: the row that was pressed says why. */
  async function add({ title, source }: AgendaSuggestion) {
    const created = await agendaApi.create({
      meeting_id: meeting.id,
      title,
      // The link and not the reason, which is read again from the live record (#110).
      source_commitment_id: source.kind === "commitment" ? source.id : null,
      source_decision_id: source.kind === "decision" ? source.id : null,
    });
    onAgenda((items) => [...items, created]);
  }

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">
        {ready.agendaItems} {ready.agendaItems === 1 ? "item" : "items"} on the agenda, {ready.packPublished ? "pack published" : "no pack published"},{" "}
        {ready.openCommitments} {ready.openCommitments === 1 ? "commitment" : "commitments"} open
        {ready.overdueCommitments > 0 && (
          <> (<span className="font-medium text-danger-emphasis">{ready.overdueCommitments} overdue</span>)</>
        )}
        , {ready.openDecisions} {ready.openDecisions === 1 ? "decision" : "decisions"} not settled.
      </p>
      {/* What a director comes for. An editor works from top to bottom. */}
      {!canEdit && readable && <Link href={`/packs#${readable.id}`} className={buttonVariants({ className: "mt-4" })}>Read the board pack</Link>}
      <Stages />

      {review ? (
        <SinceLastMeeting review={review} />
      ) : (
        <p role="alert" className="mt-4 text-sm text-muted-foreground">What changed since the last meeting could not be loaded.</p>
      )}

      <Stage step={0}>
        {unfinished.length === 0 ? (
          <p className="px-5 pt-2 pb-6 text-sm text-muted-foreground sm:px-6">
            Nothing is outstanding. No open commitments, no undecided proposals.
          </p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {shown.map((s) => (
              <UnfinishedRow
                key={s.id}
                item={s}
                members={members}
                commitment={commitments.find((c) => s.source.kind === "commitment" && c.id === s.source.id)}
                record={review?.open_commitments?.find((c) => s.source.kind === "commitment" && c.id === s.source.id)}
                moved={review?.changed_commitments?.some((c) => c.id === s.source.id && c.changes.some((x) => x.what === "due_date"))}
                today={today}
                onAgenda={!notOnAgenda.has(s.id)}
                onAdd={canEdit ? add : undefined}
              />
            ))}
          </ul>
        )}
        {more && <div className="px-5 pb-5 sm:px-6">{more}</div>}
      </Stage>

      <Stage step={1}>
        <AgendaEditor
          meetingId={meeting.id}
          items={agenda}
          onChange={(next) => onAgenda(() => next)}
          sourceNote={(item) => {
            const from = agendaItemSource(item, commitments, decisions, today);
            return (
              from && (
                <p className="mt-1 text-sm break-words text-muted-foreground">
                  <a href={sourceHref(from.source) ?? undefined} className={`text-accent-emphasis ${link}`}>{from.source.label}</a>.{" "}
                  <span>{from.reason}</span>
                </p>
              )
            );
          }}
        />
      </Stage>

      <Stage step={2}>
        {packs.length === 0 ? (
          <p className="px-5 pt-2 text-sm text-muted-foreground sm:px-6">No pack exists for this meeting yet.</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {packs.map((p) => (
              <li key={p.id}>
                <Entry
                  className="py-4"
                  margin={
                    <>
                      <Badge tone={PACK_STATUS_TONE[p.status]}>{PACK_STATUS_LABEL[p.status]}</Badge>
                      <span>Version {p.version_no}</span>
                    </>
                  }
                >
                  <Link href={`/packs#${p.id}`} className={`inline-block max-w-full py-0.5 font-semibold break-words text-foreground ${link}`}>{p.title}</Link>
                  <p className="text-sm text-muted-foreground">
                    {p.items.length === 0 ? "No documents to show" : p.items.length === 1 ? "1 document" : `${p.items.length} documents`}
                    {p.withheld_items > 0 && `, and ${p.withheld_items} withheld above your clearance`}
                  </p>
                </Entry>
              </li>
            ))}
          </ul>
        )}
        <div className="px-5 pt-3 pb-6 sm:px-6">
          {packs.length > 0 ? (
            <Link href={`/packs#${packs[0].id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>{canEdit && packs[0].status === "draft" ? "Add documents to the pack" : "Open the pack"}</Link>
          ) : (
            canEdit && <Button size="sm" onClick={() => setMaking(true)}>Create the pack</Button>
          )}
        </div>
      </Stage>
      {making && (
        <PackCreateDialog
          meetings={[meeting]}
          meeting={meeting}
          onClose={() => setMaking(false)}
          onCreated={(pack) => {
            onPack(pack);
            setMaking(false);
          }}
        />
      )}
    </>
  );
}

function Stage({ step, children }: { step: 0 | 1 | 2; children: React.ReactNode }) {
  return (
    <Card id={STAGES[step].id} className="mt-6 scroll-mt-8">
      <h2 className="px-5 pt-5 text-lg font-semibold text-foreground sm:px-6">
        <span className="mr-2 font-normal text-muted-foreground">{step + 1}</span>
        {STAGES[step].label}
      </h2>
      {children}
    </Card>
  );
}

/**
 * One open commitment or unsettled decision, and whether it is on the agenda. Added one at a
 * time: "add all" would invite taking the fourth without reading it.
 */
function UnfinishedRow({
  item,
  members,
  commitment,
  record,
  moved,
  today,
  onAgenda,
  onAdd,
}: {
  item: AgendaSuggestion;
  members: BoardMember[];
  commitment?: Commitment;
  /** Its decision and last update, where the review has them. */
  record?: PackReview["open_commitments"][number];
  moved?: boolean;
  today: string;
  onAgenda: boolean;
  onAdd?: (s: AgendaSuggestion) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const onAgendaLink = useRef<HTMLAnchorElement>(null);
  const owner = members.find((m) => m.id === commitment?.owner_board_member_id)?.full_name;
  const late = commitment !== undefined && isOverdue(commitment, today);

  // The button that was pressed is gone, so focus goes to what replaced it.
  useEffect(() => {
    if (added) onAgendaLink.current?.focus();
  }, [added]);

  async function add() {
    setBusy(true);
    setFailed(null);
    try {
      await onAdd?.(item);
      setAdded(true);
    } catch (e) {
      setFailed(
        e instanceof ApiError
          ? e.isUnretryableConflict
            ? "The agenda is locked: the meeting has already started."
            : serverMessage(e)
          : "Could not reach the server.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <Entry
        className="py-4"
        margin={
          <>
            {late
              ? <Badge tone="danger">Overdue</Badge>
              : commitment
                ? <Badge tone={COMMITMENT_STATUS_TONE[commitment.status]}>{COMMITMENT_STATUS_LABEL[commitment.status]}</Badge>
                : <Badge tone={DECISION_STATUS_TONE.proposed}>{DECISION_STATUS_LABEL.proposed}</Badge>}
            {commitment?.due_date && <span>Due {formatDay(commitment.due_date)}</span>}
          </>
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-[1_1_12rem]">
            <a href={sourceHref(item.source) ?? undefined} className={`inline-block max-w-full py-0.5 font-semibold break-words text-foreground ${link}`}>{item.title}</a>
            <p className="text-sm text-muted-foreground">{item.source.label}{owner && `, ${owner}`}</p>
            {(commitment?.status === "blocked" || moved) && <p className="text-sm font-medium text-foreground">{item.reason}</p>}
            {record && <FromTheRecord commitment={record} />}
          </div>
          {onAgenda ? (
            <a ref={onAgendaLink} href="#agenda" className={`py-1 text-sm text-accent-emphasis ${link}`}>On the agenda</a>
          ) : (
            onAdd && <Button variant="secondary" size="sm" onClick={add} loading={busy} aria-label={`Add to agenda: ${item.title}`}>Add to agenda</Button>
          )}
        </div>
        {failed && <p role="alert" className="mt-2 text-sm text-danger-emphasis">{failed}</p>}
      </Entry>
    </li>
  );
}
