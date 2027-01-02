"use client";

import Link from "next/link";
import { DecisionBadge } from "@/components/decision-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { RecordText } from "@/components/ui/record-text";
import type { GraphView } from "@/lib/graph";
import { stanceCount, type Decision } from "@/lib/decisions";
import { cn, formatDate } from "@/lib/utils";
import { MINUTES_STATUS_LABEL, MINUTES_STATUS_TONE, supersededBy, type Minutes } from "@/lib/minutes";

/**
 * One set of minutes. The body is free text and is shown as it was typed: reading headings or
 * actions into it would promise a format nobody agreed.
 */
export function MinutesCard({
  minutes,
  all,
  decided,
  memory,
  meetingTitle,
  meetingDate,
  onEdit,
  onFinalise,
  onCorrect,
}: {
  minutes: Minutes;
  all: Minutes[];
  /** What the meeting decided. Null when that could not be read. */
  decided: Decision[] | null;
  memory: GraphView | null | undefined;
  meetingTitle?: string;
  meetingDate?: string | null;
  /** Absent when the reader may not, or the record no longer allows it. */
  onEdit?: () => void;
  onFinalise?: () => void;
  onCorrect?: () => void;
}) {
  const replacement = supersededBy(minutes, all);
  // Until the correction is final, this record still stands.
  const drafted = replacement?.status === "draft";

  return (
    <Entry
      margin={
        <>
          <Badge tone={MINUTES_STATUS_TONE[minutes.status]}>{MINUTES_STATUS_LABEL[minutes.status]}</Badge>
          <span>Version {minutes.version_no}</span>
          <span>
            {minutes.finalised_at ? `Finalised ${formatDate(minutes.finalised_at)}` : `Drafted ${formatDate(minutes.created_at)}`}
          </span>
        </>
      }
      aside={
        <div className="text-sm">
          <h3 className="font-semibold text-foreground">Decided at this meeting</h3>
          {decided === null ? (
            <p className="mt-1 text-muted-foreground">The decisions could not be loaded.</p>
          ) : decided.length === 0 ? (
            <p className="mt-1 text-muted-foreground">No decision is recorded.</p>
          ) : (
            <ul className="mt-2 space-y-3">
              {decided.map((d) => (
                <li key={d.id}>
                  <Link href={`/decisions/${d.id}`} className="font-medium break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{d.title}</Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground"><DecisionBadge decision={d} memory={memory} />{stanceCount(d)}</p>
                </li>
              ))}
            </ul>
          )}
          <Link href={`/meetings/${minutes.meeting_id}`} className="mt-4 inline-block py-0.5 font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Open the meeting</Link>
        </div>
      }
      actions={(onEdit || onFinalise || onCorrect) && (
        <>
          {onFinalise && <Button size="sm" variant="secondary" onClick={onFinalise}>Finalise</Button>}
          {onEdit && <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>}
          {onCorrect && <Button size="sm" variant="secondary" onClick={onCorrect}>Correct</Button>}
        </>
      )}
    >
      <h2
        className={cn(
          "text-lg leading-snug font-semibold break-words text-foreground",
          minutes.superseded_by_id && !drafted && "text-muted-foreground",
        )}
      >
        {meetingTitle ?? "Meeting not found"}{meetingDate && `, ${formatDate(meetingDate)}`}
      </h2>
      {replacement && (
        <a
          href={`#${replacement.id}`}
          className="inline-block py-0.5 text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {drafted ? "Correction drafted:" : "Corrected by"} version {replacement.version_no}
        </a>
      )}
      {minutes.correction_reason && <p className="mt-1 text-sm break-words whitespace-pre-line text-muted-foreground">Corrected because: {minutes.correction_reason}</p>}
      <RecordText className="mt-3">{minutes.body}</RecordText>
    </Entry>
  );
}
