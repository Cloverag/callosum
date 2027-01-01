"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { EmptyList } from "@/components/ui/empty-list";
import { useFilter } from "@/lib/use-filter";
import { StatusFilter } from "@/components/ui/status-filter";
import type { ApiError } from "@/lib/http";
import { Card } from "@/components/ui/card";
import {
  PACK_LOCKED_MEETING_STATUSES,
  PACK_STATUSES,
  PACK_STATUS_TONE,
  PACK_STATUS_LABEL,
  packsApi,
  type BoardPack,
  type PackStatus,
} from "@/lib/packs";
import { documentsApi, type Document } from "@/lib/documents";
import { byMeetingOrder, isPast, meetingsApi, type Meeting } from "@/lib/meetings";
import { formatDate } from "@/lib/utils";
import { useSaves } from "@/lib/saved";
import { placed, usePlace } from "@/lib/use-place";
import { PackCard } from "./pack-card";
import { PackBuilder } from "./pack-builder";
import { PackCreateDialog } from "./pack-create-dialog";

type Loaded = { packs: BoardPack[]; documents: Document[] };

export default function PacksPage() {
  const canEdit = useCanEdit();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [active, setActive] = useFilter(PACK_STATUSES);
  // Which dialog is open. The builder holds its own copy of the pack and reports every
  // server response back through `upsert`, so the cards behind it stay current.
  const [creating, setCreating] = useState<boolean | Meeting>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [versioning, setVersioning] = useState<BoardPack | null>(null);

  function upsert(...incoming: BoardPack[]) {
    setData((prev) => {
      const base = prev ?? { packs: [], documents: [] };
      const byId = new Map(base.packs.map((p) => [p.id, p]));
      for (const p of incoming) byId.set(p.id, p);
      return { ...base, packs: [...byId.values()] };
    });
  }

  const saves = useSaves();
  useEffect(() => {
    let stale = false;
    Promise.all([meetingsApi.list(), documentsApi.list(), packsApi.list()])
      .then(([ms, d, p]) => {
        if (stale) return;
        setMeetings(ms);
        setData({ packs: byMeetingOrder(p, ms), documents: d });
      })
      .catch((e) => {
        if (stale) return;
        setError(asApiError(e));
      });
    return () => {
      stale = true;
    };
  }, [saves]);

  const packs = data?.packs ?? null;
  usePlace(packs !== null);
  const documents = data?.documents ?? [];

  const meetingById = useMemo(() => new Map((meetings ?? []).map((m) => [m.id, m])), [meetings]);
  const without = (meetings ?? []).filter((m) => !PACK_LOCKED_MEETING_STATUSES.has(m.status) && !isPast(m) && !packs?.some((p) => p.meeting_id === m.id));
  const editing = packs?.find((p) => p.id === editingId) ?? null;

  // Counts packs, which every reader can see. The items in one are never totalled.
  const counts = useMemo(() => {
    const c = new Map<PackStatus, number>();
    for (const p of packs ?? []) c.set(p.status, (c.get(p.status) ?? 0) + 1);
    return c;
  }, [packs]);

  const visible = useMemo(() => {
    if (!packs) return null;
    return active.size === 0 ? packs : packs.filter((p) => active.has(p.status));
  }, [packs, active]);

  return (
    <div className="page">
      <PageHeader
        title="Board packs"
        description="What the board reads before each meeting."
        actions={
          canEdit && (
            <Button onClick={() => setCreating(true)} disabled={meetings === null}>
              New pack
            </Button>
          )
        }
      />

      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        <StatusFilter statuses={PACK_STATUSES} label={PACK_STATUS_LABEL} tone={PACK_STATUS_TONE} counts={packs && counts} active={active} onChange={setActive} />
        {active.size > 0 && <Button variant="ghost" size="sm" onClick={() => setActive(new Set())}>Clear</Button>}
      </div>

      <div className="mt-6">
        {error ? (
          <LoadFailed what="Board packs" error={error} />
        ) : visible === null ? (
          <ListLoading what="board packs" />
        ) : visible.length === 0 ? (
          active.size > 0 ? (
            <EmptyList title="No board packs match these filters." />
          ) : (
            <EmptyList title="No board packs yet.">
              A pack gathers a meeting’s documents, so the board reads the same version of each.
            </EmptyList>
          )
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {visible.map((p) => (
                // The id is where the links between versions land.
                <li key={p.id} id={p.id} className={placed}>
                  <PackCard
                    pack={p}
                    all={packs ?? []}
                    documents={documents}
                    meetingTitle={meetingById.get(p.meeting_id)?.title}
                    meetingStatus={meetingById.get(p.meeting_id)?.status}
                    onEdit={canEdit ? () => setEditingId(p.id) : undefined}
                    onNewVersion={canEdit ? () => setVersioning(p) : undefined}
                  />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {/* What is missing, beside what there is. */}
      {packs && active.size === 0 && without.length > 0 && (
        <Card className="mt-6">
          <h2 className="px-5 pt-5 pb-3 text-lg font-semibold text-foreground sm:px-6">Meetings without a pack</h2>
          <ul className="divide-y divide-border border-t border-border">
            {without.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <Link href={`/meetings/${m.id}`} className="py-0.5 font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{m.title}</Link>
                  <p className="text-sm text-muted-foreground">{m.scheduled_start ? formatDate(m.scheduled_start) : "No date yet"}</p>
                </div>
                {canEdit && <Button size="sm" variant="secondary" onClick={() => setCreating(m)} aria-label={`New pack: ${m.title}`}>New pack</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {creating && (
        <PackCreateDialog
          meetings={meetings ?? []}
          meeting={creating === true ? undefined : creating}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            upsert(created);
            setCreating(false);
            setEditingId(created.id);
          }}
        />
      )}
      {versioning && (
        <PackCreateDialog
          meetings={meetings ?? []}
          supersedes={versioning}
          onClose={() => setVersioning(null)}
          onCreated={(replacement, superseded) => {
            upsert(...(superseded ? [superseded, replacement] : [replacement]));
            setVersioning(null);
            setEditingId(replacement.id);
          }}
        />
      )}
      {editing && (
        <PackBuilder
          key={editing.id}
          pack={editing}
          meeting={meetingById.get(editing.meeting_id)}
          documents={documents}
          onChanged={(p) => upsert(p)}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  );
}
