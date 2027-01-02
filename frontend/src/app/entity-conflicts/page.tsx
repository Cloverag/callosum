"use client";

import { useEffect, useRef, useState } from "react";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import { Passage } from "@/components/ui/passage";
import { apiClient, type EntityConflict } from "@/lib/api";
import { SaveFailed } from "@/components/ui/save-failed";
import { joinAliases, nodeTypeLabel } from "@/lib/graph";
import { useMemory } from "@/lib/use-memory";
import type { ApiError } from "@/lib/http";
import { formatDate } from "@/lib/utils";
import { announceSaved } from "@/lib/saved";

/** Pairs of names that look alike. A person says whether each pair is one thing or two. */
export default function DuplicateNamesPage() {
  const [conflicts, setConflicts] = useState<EntityConflict[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [writeError, setWriteError] = useState<ApiError | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useSaid();
  const queueRef = useRef<HTMLDivElement>(null);
  const memory = useMemory();
  const joined = memory ? joinAliases(memory).nodes.filter((n) => n.also?.length) : [];

  useEffect(() => {
    apiClient.getPendingConflicts().then(setConflicts).catch((e) => setError(asApiError(e)));
  }, []);

  async function resolve(id: string, action: "approve" | "reject") {
    setProcessingId(id);
    setWriteError(null);
    try {
      if (action === "approve") await apiClient.approveConflict(id);
      else await apiClient.rejectConflict(id);
      // Only once the server has said so.
      setConflicts((prev) => (prev ?? []).filter((c) => c.id !== id));
      setAnnouncement(action === "approve" ? "Names merged." : "Both names kept.");
      announceSaved(); // "Already joined" below is read from the memory
      // The button that had focus has gone with its pair.
      queueRef.current?.focus();
      // The next pair slides under the pointer. A second click meant for this one must not decide that one.
      await new Promise((done) => setTimeout(done, 700));
    } catch (e) {
      const error = asApiError(e);
      if (error.status === 404) {
        setConflicts((prev) => (prev ?? []).filter((c) => c.id !== id));
        setAnnouncement("Somebody settled that pair already.");
        queueRef.current?.focus();
      }
      // Not the load error: the list is still here and still true.
      else setWriteError(error);
    } finally {
      setProcessingId(null);
    }
  }

  const canEdit = useCanEdit();
  return (
    <div className="page">
      <PageHeader title="Duplicate names" description={!canEdit ? "When two names look alike, a founder, an admin or an executive says here whether they are the same." : conflicts?.length === 0 ? "When two names look alike, you say here whether they are the same." : "These names look alike. Read where each one appears, and say whether they are the same."} />

      {writeError && (
        <p role="alert" className="mt-6 text-sm text-danger-emphasis">
          <SaveFailed error={writeError} what="recorded" /> The pair is still waiting.
        </p>
      )}
      <Said>{announcement}</Said>

      <div ref={queueRef} tabIndex={-1} role="region" aria-label="Names to settle" className="mt-6 focus-visible:outline-none">
        {error ? (
          <LoadFailed what="Duplicate names" error={error} />
        ) : conflicts === null ? (
          <ListLoading what="duplicate names" />
        ) : conflicts.length === 0 ? (
          <EmptyList title="No new duplicate names to settle">Names that look alike appear here as facts are approved. The ones already settled are joined in Memory.</EmptyList>
        ) : (
          <Card>
            <ul className="divide-y divide-border">
              {conflicts.map((c) => (
                <li key={c.id}>
                  <Pair pair={c} busy={processingId === c.id} disabled={processingId !== null} onResolve={(action) => resolve(c.id, action)} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {joined.length > 0 && (
        <Card className="mt-6">
          <h2 className="px-5 pt-5 pb-3 text-lg font-semibold text-foreground sm:px-6">Already joined</h2>
          <ul className="divide-y divide-border border-t border-border">
            {joined.map((n) => (
              <li key={n.id} className="px-5 py-4 text-sm sm:px-6">
                <p className="font-semibold break-words text-foreground">{n.label}</p>
                <p className="mt-0.5 text-muted-foreground">Also called {new Intl.ListFormat("en").format(n.also!)}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Pair({ pair, busy, disabled, onResolve }: {
  pair: EntityConflict;
  busy: boolean;
  disabled: boolean;
  onResolve: (action: "approve" | "reject") => void;
}) {
  const canEdit = useCanEdit();
  const which = `${pair.name_a} and ${pair.name_b}`;

  return (
    <Entry
      margin={
        <>
          <span>{formatDate(pair.created_at)}</span>
          <span>{nodeTypeLabel(pair.type_a)}</span>
          <span>{Math.round(pair.similarity * 100)}% alike</span>
        </>
      }
    >
      <div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-2">
        <Name name={pair.name_a} quote={pair.quote_a} />
        <Name name={pair.name_b} quote={pair.quote_b} />
      </div>
      {canEdit && (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={busy} disabled={disabled} onClick={() => onResolve("approve")} aria-label={`Same: merge them, ${which}`}>
            Same: merge them
          </Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onResolve("reject")} aria-label={`Different: keep both, ${which}`}>
            Different: keep both
          </Button>
        </div>
      )}
    </Entry>
  );
}

/** The words are the first sentence of the passage that uses the name, not proof of it, so they are not marked. */
function Name({ name, quote }: { name: string; quote: string | null }) {
  return (
    <div className="min-w-0">
      <h2 className="text-lg font-semibold break-words text-foreground">{name}</h2>
      {quote
        ? <Passage verified={false} quote={quote} source="How the passage that names it begins" className="mt-2" />
        : <p className="mt-2 text-sm text-muted-foreground">Its passage could not be found.</p>}
    </div>
  );
}
