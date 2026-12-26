"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { asApiError } from "@/components/ui/load-failed";
import { Skeleton } from "@/components/vendor/skeleton";
import type { ApiError } from "@/lib/http";
import { loadFailedText } from "@/lib/error-text";
import { formatDate } from "@/lib/utils";
import { documentsApi, type Document, type DocumentChain } from "@/lib/documents";
import { WHO_SEES } from "./who-sees";

/**
 * Every version of one document.
 *
 * A later version can be more private than an earlier one, so the list may go on past what this
 * reader may see. They are told how many, and nothing else (`rules.md` §2). When the newest is
 * among them the API sends no `current_id`, and this says so: calling the newest readable one
 * current would present a corrected document as the one in force.
 */
export function VersionChain({ document }: { document: Document }) {
  // Tagged with the id it was loaded for, so one document's versions are never shown for another.
  const [loaded, setLoaded] = useState<{ id: string; chain?: DocumentChain; error?: ApiError } | null>(null);

  useEffect(() => {
    let live = true;
    const id = document.id;
    documentsApi
      .versions(id)
      .then((chain) => live && setLoaded({ id, chain }))
      .catch((e) => live && setLoaded({ id, error: asApiError(e) }));
    return () => {
      live = false;
    };
  }, [document.id]);

  const { chain, error } = loaded?.id === document.id ? loaded : {};

  if (error) {
    return <p role="status" className="text-sm text-muted-foreground">{loadFailedText("The versions", error)}</p>;
  }
  if (!chain) {
    return (
      <div aria-busy="true" className="space-y-3">
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-4 w-2/5" />
      </div>
    );
  }
  if (chain.revisions.length === 1 && chain.withheld === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This is the only version. A corrected one can be added beside it. The original is never changed.
      </p>
    );
  }

  return (
    <>
      <ol className="space-y-3">
        {chain.revisions.map((revision) => (
          <li key={revision.id} className="text-sm">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              <span>Version {revision.revision}</span>
              <span>{formatDate(revision.ingested_at)}</span>
              {revision.id === chain.current_id && <Badge tone="success">Current</Badge>}
            </p>
            <p className="font-medium break-words text-foreground">{revision.title}</p>
            <p className="text-muted-foreground">{WHO_SEES[revision.sensitivity]}</p>
          </li>
        ))}
      </ol>
      {chain.withheld > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {chain.withheld} withheld: {chain.withheld === 1 ? "a later version is" : "later versions are"} above your clearance.
        </p>
      )}
      {chain.current_id === null && (
        <p role="status" className="mt-2 text-sm font-medium text-warning-emphasis">
          The current version is not visible to you. What you can see here has been replaced, so do not act on it.
        </p>
      )}
    </>
  );
}
