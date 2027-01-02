"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { FieldValue } from "@/components/ui/field-value";
import { withheld as withheldState } from "@/lib/field-state";
import { cn, formatDate } from "@/lib/utils";
import {
  PACK_STATUS_LABEL,
  PACK_STATUS_TONE,
  isEditable,
  PACK_LOCKED_MEETING_STATUSES,
  resolveItems,
  supersededBy,
  versionTrail,
  type BoardPack,
} from "@/lib/packs";
import { WHO_SEES } from "@/app/documents/who-sees";
import { DOC_TYPE_LABEL, type Document } from "@/lib/documents";

const link =
  "text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/**
 * One board pack and the documents in it. A pack claims to be the material for its meeting, so
 * what the reader may not see is counted (ADR-018), and only counted.
 */
export function PackCard({
  pack,
  all,
  documents,
  meetingTitle,
  meetingStatus,
  onEdit,
  onNewVersion,
}: {
  pack: BoardPack;
  all: BoardPack[];
  documents: Document[];
  meetingTitle?: string;
  /** Hints which controls to offer; the server enforces the same rule regardless. */
  meetingStatus?: string;
  onEdit?: () => void;
  onNewVersion?: () => void;
}) {
  const replacement = supersededBy(pack, all);
  // Until the new version is published, this is still the pack the board was sent.
  const drafted = replacement?.status === "draft";
  const trail = versionTrail(pack, all);
  const canEdit = onEdit && isEditable(pack, meetingStatus);
  const canIssueNew =
    onNewVersion &&
    pack.status === "published" &&
    !pack.superseded_by_id &&
    meetingStatus !== undefined &&
    !PACK_LOCKED_MEETING_STATUSES.has(meetingStatus);
  const rows = resolveItems(pack.items, documents);

  return (
    <Entry
      margin={
        <>
          <Badge tone={PACK_STATUS_TONE[pack.status]}>{PACK_STATUS_LABEL[pack.status]}</Badge>
          <span>Version {pack.version_no}</span>
          <span>{pack.published_at ? `Published ${formatDate(pack.published_at)}` : `Created ${formatDate(pack.created_at)}`}</span>
        </>
      }
      aside={
        <div className="text-sm">
          <h3 className="font-semibold text-foreground">For the meeting</h3>
          <p className="mt-1 break-words text-muted-foreground">
            {meetingTitle ? <Link href={`/meetings/${pack.meeting_id}`} className={cn(link, "max-sm:inline-block max-sm:py-3")}>{meetingTitle}</Link> : "Meeting not found"}
            {meetingStatus === "cancelled" && <span className="block">This meeting was cancelled.</span>}
          </p>
          {trail.length > 1 && (
            <nav
              aria-label={`Versions of ${pack.title}, from version ${pack.version_no}`}
              className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
            >
              <span className="text-muted-foreground">Versions</span>
              {trail.map((v) =>
                v.id === pack.id ? (
                  <span key={v.id} aria-current="true" className="py-1 font-medium text-foreground">
                    {v.version_no} · {PACK_STATUS_LABEL[v.status]}
                  </span>
                ) : (
                  <a key={v.id} href={`#${v.id}`} className={cn("py-1", link)}>
                    {v.version_no} · {PACK_STATUS_LABEL[v.status]}
                  </a>
                ),
              )}
            </nav>
          )}
        </div>
      }
      actions={
        (canEdit || canIssueNew) && (
          <>
            {canEdit && <Button variant="secondary" size="sm" onClick={onEdit}>Edit pack</Button>}
            {canIssueNew && <Button variant="secondary" size="sm" onClick={onNewVersion}>New version</Button>}
          </>
        )
      }
    >
      <h2
        className={cn(
          "text-lg leading-snug font-semibold break-words text-foreground",
          // Replaced: history, and not what anyone should read from.
          pack.superseded_by_id && !drafted && "text-muted-foreground",
        )}
      >
        {pack.title}
      </h2>

      {replacement && (
        <a href={`#${replacement.id}`} className={cn("inline-block py-0.5 text-sm font-medium", link)}>
          {drafted ? "New version drafted:" : "Replaced by"} version {replacement.version_no}
        </a>
      )}

      {rows.length > 0 ? (
        <ol className="mt-3 space-y-2 text-sm">
          {rows.map(({ item, document }) => (
            // Keyed by id: the position is renumbered for each reader.
            <li key={item.id} className="flex items-baseline gap-2">
              <span className="w-4 shrink-0 text-muted-foreground tabular-nums" aria-hidden>{item.position}</span>
              <div className="min-w-0">
                {document ? (
                  <>
                    <DocumentLink id={document.id}>{document.title}</DocumentLink>
                    <p className="text-xs text-muted-foreground">{DOC_TYPE_LABEL[document.doc_type] ?? "Document"}. {WHO_SEES[document.sensitivity]}.</p>
                  </>
                ) : (
                  // A broken link, not a withheld document: those never arrive.
                  <p className="text-muted-foreground">Document not found</p>
                )}
                {item.note && <p className="mt-0.5 break-words text-muted-foreground">{item.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">No documents to show in this pack.</p>
      )}

      {pack.withheld_items > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          <FieldValue state={withheldState<number>(pack.withheld_items)} />.{" "}
          {pack.withheld_items === 1 ? "It is" : "They are"} above your clearance, so this pack is not everything the
          board holds for this meeting.
        </p>
      )}

    </Entry>
  );
}
