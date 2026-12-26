"use client";

import { useEffect, useState } from "react";
import { DocumentLink } from "@/components/ui/document-link";
import { FieldValue } from "@/components/ui/field-value";
import { withheld as withheldState } from "@/lib/field-state";
import { ApiError } from "@/lib/http";
import { loadFailedText } from "@/lib/error-text";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { meetingsApi, type MeetingMaterial } from "@/lib/meetings";

/**
 * What a meeting's reader has been given to prepare from. It claims to be all of it, so what is
 * above their clearance is counted (ADR-018), and only counted: the server sends no more than that.
 */
export function MaterialList({ meetingId, besides }: {
  meetingId: string;
  /** Documents the page shows already, by id. Then this says only what is left, or nothing. */
  besides?: ReadonlySet<string>;
}) {
  // Tagged with the meeting it was loaded for, so the previous meeting's material is
  // never shown for the next one and nothing has to be cleared when `meetingId` changes.
  const [loaded, setLoaded] = useState<{ id: string; material?: MeetingMaterial; error?: ApiError } | null>(null);

  useEffect(() => {
    let live = true;
    const id = meetingId;
    meetingsApi
      .material(id)
      .then((material) => live && setLoaded({ id, material }))
      .catch(
        (e) =>
          live &&
          setLoaded({ id, error: e instanceof ApiError ? e : new ApiError(0, "network", "Could not reach the server.") }),
      );
    return () => {
      live = false;
    };
  }, [meetingId]);

  const current = loaded?.id === meetingId ? loaded : null;
  const material = current?.material ?? null;
  const error = current?.error ?? null;

  if (error) {
    return (
      <p className="mt-1 text-sm text-muted-foreground" role="status">
        {loadFailedText("The material for this meeting", error)}
      </p>
    );
  }

  if (material === null) return <p className="mt-1 text-sm text-muted-foreground" aria-busy="true">Loading the material…</p>;

  const documents = material.documents.filter((d) => !besides?.has(d.id));
  if (besides && documents.length === 0 && material.withheld === 0) return <p className="mt-1 text-sm text-muted-foreground">Nothing beyond the agenda and the pack.</p>;

  // Not the same as "all of it is withheld", which looks identical in the list.
  if (material.documents.length === 0 && material.withheld === 0) {
    return <p className="mt-1 text-sm text-muted-foreground">No material has been assigned to this meeting yet.</p>;
  }

  return (
    <div className="mt-1 text-sm">
      {documents.length > 0 && <ul className="space-y-1">
        {documents.map((doc) => (
          <li key={doc.id} className="flex flex-wrap items-baseline gap-x-2">
            <DocumentLink id={doc.id}>{doc.title}</DocumentLink>
            <span className="text-xs text-muted-foreground">
              {doc.revision > 1 && <><span>v{doc.revision}</span> · </>}
              {SENSITIVITY_LABEL[doc.sensitivity]}
            </span>
          </li>
        ))}
      </ul>}
      {material.withheld > 0 && (
        <p className="mt-2 text-muted-foreground">
          <FieldValue state={withheldState<number>(material.withheld)} />.{" "}
          {material.withheld === 1 ? "It is" : "They are"} above your clearance, so this list is not everything the board
          holds for this meeting.
        </p>
      )}
    </div>
  );
}
