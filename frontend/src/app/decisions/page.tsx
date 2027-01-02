"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Said } from "@/components/ui/said";
import { Input } from "@/components/ui/input";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { useFilter } from "@/lib/use-filter";
import { StatusFilter } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import {
  DECISION_STATUSES,
  DECISION_STATUS_TONE,
  DECISION_STATUS_LABEL,
  decisionsApi,
  type DecisionBrief,
  type DecisionStatus,
  supersededBy,
} from "@/lib/decisions";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { unrecorded } from "@/lib/graph";
import { Unrecorded } from "@/components/unrecorded";
import { announceSaved, useSaved } from "@/lib/saved";
import { useMemory } from "@/lib/use-memory";
import { placed, usePlace } from "@/lib/use-place";
import { useLinked, usePaged } from "@/lib/paged";
import { ShowMore } from "@/components/ui/show-more";
import { cn } from "@/lib/utils";
import { control } from "../notes/notes-dialog";
import { DecisionCard } from "./decision-card";
import { useDecisionWork } from "./decision-forms";

type Find = { q: string; topic: string; meeting_id: string };
const ALL: Find = { q: "", topic: "", meeting_id: "" };

/** `asked` is what the reader looks for, as JSON, or nothing for every decision. */
const readDecisions = (asked: string, limit: number, after?: string) => {
  const { status, ...find }: Partial<Find> & { status?: string } = asked ? JSON.parse(asked) : {};
  return decisionsApi.page({ limit, after, status: status?.split(",") as DecisionStatus[] | undefined, ...find });
};

/** The whole search stays in the address, like the status filter. */
function keep(status: ReadonlySet<string>, find: Find) {
  const search = new URLSearchParams(Object.entries({ status: [...status].join(","), ...find }).filter(([, v]) => v));
  window.history.replaceState(null, "", window.location.pathname + (search.size > 0 ? `?${search}` : ""));
}

export default function DecisionsPage() {
  const [failed, setError] = useState<ApiError | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [active, setStatuses] = useFilter(DECISION_STATUSES);
  const [find, setFind] = useState(ALL);
  const [typed, setTyped] = useState("");
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [topics, setTopics] = useState<string[]>([]);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search);
    const found = { q: asked.get("q") ?? "", topic: asked.get("topic") ?? "", meeting_id: asked.get("meeting_id") ?? "" };
    if (!Object.values(found).some(Boolean)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address lives outside React.
    setFind(found);
    setTyped(found.q);
  }, []);
  /** With the words as they are typed by now. */
  const now = { ...find, q: typed.trim() };
  function search(status: Set<DecisionStatus>, next: Find) {
    setStatuses(status);
    setFind(next);
    keep(status, next);
  }
  function type(words: string) {
    setTyped(words);
    // At once: a change of the address takes back a click on a link that came just before it.
    keep(active, { ...find, q: words.trim() });
  }
  // The words are sent once the reader stops typing.
  useEffect(() => {
    const q = typed.trim();
    if (q === find.q) return;
    const wait = setTimeout(() => setFind({ ...find, q }), 300);
    return () => clearTimeout(wait);
  }, [typed, find]);
  const searching = Object.values(find).some(Boolean);
  const filtered = searching || active.size > 0;

  const asked = Object.fromEntries(Object.entries({ status: [...active].sort().join(","), ...find }).filter(([, v]) => v));
  const list = usePaged(readDecisions, filtered ? JSON.stringify(asked) : "", searching);
  const { load: loadDecisions } = list;
  /** The list does not hold every decision. */
  const partial = list.partial || searching;
  const error = failed ?? list.error;
  const decisions = meetings && members && (list.page?.items ?? null);
  const loadLists = useCallback(() => {
    // Without these only the topic filter, the owners and the positions are missing.
    decisionsApi.topics().then(setTopics, () => setTopics([]));
    boardMembersApi.list({ active: "all" }).then(setMembers, () => setMembers([]));
    return meetingsApi.list().then(setMeetings).catch((e) => setError(asApiError(e)));
  }, []);
  useEffect(() => void loadLists(), [loadLists]);
  useEffect(() => void loadDecisions(), [loadDecisions]);
  /** Every decision by name, read only when the page does not hold them all. */
  const [index, setIndex] = useState<DecisionBrief[] | null>(null);
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    if (partial) decisionsApi.brief().then(setIndex, () => setIndex(null));
  }, [partial, saves]);
  const load = useCallback(() => {
    setSaves((n) => n + 1);
    return Promise.all([loadLists(), loadDecisions()]);
  }, [loadLists, loadDecisions]);
  useSaved(load);
  const linked = useLinked(decisions, partial, decisionsApi.get);
  const names = partial ? index : decisions;
  const memory = useMemory();
  // The quotes push the list down when they arrive, so a link lands only after them.
  usePlace(decisions !== null && memory !== undefined && !linked.waiting);

  const { add, movesFor, dialog, announcement, half, openMeetings, canEdit } = useDecisionWork(meetings, members, load);

  const meetingById = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, m])), [meetings]);

  // Of every decision, not of what the filter leaves or of what is loaded.
  const tally = list.last?.counts;
  const counts = useMemo(() => new Map(Object.entries(tally ?? {}) as [DecisionStatus, number][]), [tally]);

  // The memory can hold a decision that this list does not, and a reader who sees both asks why.
  const left = { ...unrecorded(names ? memory ?? null : null, null, names?.map((d) => d.title) ?? [], []), work: [] };

  const visible = useMemo(() => {
    if (!decisions) return null;
    // What still needs an outcome first; the sort is stable, so the server's order holds within each group.
    const extra = linked.record && !decisions.some((d) => d.id === linked.record!.id) ? [linked.record] : [];
    return [...decisions, ...extra]
      .filter((d) => active.size === 0 || active.has(d.status))
      .sort((a, b) => Number(b.status === "proposed") - Number(a.status === "proposed"));
  }, [decisions, active, linked.record]);

  return (
    <div className="page">
      <PageHeader
        title="Decisions"
        description="What the board decided, who stood where, and what they said."
        actions={canEdit && (
          <Button disabled={!meetings || !members} onClick={add}>
            Add decision
          </Button>
        )}
      />
      <Said>{announcement}</Said>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Input type="search" aria-label="Search decisions" placeholder="Search decisions" value={typed} maxLength={200} onChange={(e) => type(e.target.value)} className="w-full sm:w-64" />
        {(topics.length > 0 || find.topic) && (
          <select aria-label="Topic" value={find.topic} onChange={(e) => search(active, { ...now, topic: e.target.value })} className={cn(control, "w-full sm:w-52")}>
            <option value="">All topics</option>
            {topics.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        {meetings && meetings.length > 0 && (
          <select aria-label="Meeting" value={find.meeting_id} onChange={(e) => search(active, { ...now, meeting_id: e.target.value })} className={cn(control, "w-full sm:w-52")}>
            <option value="">All meetings</option>
            {meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        )}
        <StatusFilter statuses={DECISION_STATUSES} label={DECISION_STATUS_LABEL} tone={DECISION_STATUS_TONE} counts={list.last && counts} active={active} onChange={(next) => search(next, now)} />
        {filtered && (
          <Button size="sm" variant="ghost" onClick={() => { setTyped(""); search(new Set(), ALL); }}>Clear</Button>
        )}
      </div>

      {half && <p role="alert" className="mt-4 text-sm text-danger-emphasis">{half}</p>}
      {memory === null && !error && (
        <p role="alert" className="mt-4 text-sm text-foreground">
          The memory could not be loaded. A decision here may have been replaced since, and some quotes are missing.{" "}
          <Button size="sm" variant="ghost" className="-my-1" onClick={announceSaved}>Try again</Button>
        </p>
      )}

      <div className="mt-6">
        {error ? (
          <LoadFailed what="Decisions" error={error} />
        ) : visible === null ? (
          <ListLoading what="decisions" />
        ) : visible.length === 0 ? (
          <EmptyList title={filtered ? "No decisions match these filters." : "No decisions yet."}>
            {!filtered && (canEdit ? "Add one, or approve one the AI suggests from your meeting notes." : "They appear here once the board records one.")}
          </EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((d) => (
                // A replaced decision links to its replacement by id.
                <li key={d.id} id={d.id} className={placed}>
                  <DecisionCard
                    decision={d}
                    all={names ?? decisions ?? []}
                    memory={memory ?? null}
                    members={members ?? []}
                    meetingTitle={meetingById.get(d.meeting_id)?.title}
                    meetingDate={meetingById.get(d.meeting_id)?.scheduled_start}
                    {...movesFor(d, supersededBy(d, names ?? decisions ?? []))}
                  />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!error && list.page && (
          <ShowMore shown={list.page.items.length} total={list.page.total} busy={list.busy} error={list.moreError} onMore={list.more} />
        )}
        {!filtered && left.decisions.length > 0 && (
          <Card className="mt-6 px-5 pt-5 pb-2 sm:px-6">
            <h2 className="text-lg font-semibold text-foreground">Named in your documents, not recorded here</h2>
            <Unrecorded left={left} closed={(meeting) => !openMeetings.some((m) => m.title === meeting)} />
          </Card>
        )}
      </div>

      {dialog}
    </div>
  );
}
