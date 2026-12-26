"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { RecordText } from "@/components/ui/record-text";
import { cn, formatDate } from "@/lib/utils";
import { MINUTES_STATUS_LABEL, MINUTES_STATUS_TONE, supersededBy, type Minutes } from "@/lib/minutes";

/**
 * One set of minutes. The body is free text and is shown as it was typed: reading headings or
 * actions into it would promise a format nobody agreed.
 */
export function MinutesCard({
  minutes,
  all,
  meetingTitle,
  meetingDate,
  onEdit,
  onFinalise,
  onCorrect,
}: {
  minutes: Minutes;
  all: Minutes[];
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
    >
      <h2
        className={cn(
          "text-base font-semibold break-words text-foreground",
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
      <RecordText className="mt-3">{minutes.body}</RecordText>

      {(onEdit || onFinalise || onCorrect) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {onFinalise && <Button size="sm" variant="secondary" onClick={onFinalise}>Finalise</Button>}
          {onEdit && <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>}
          {onCorrect && <Button size="sm" variant="secondary" onClick={onCorrect}>Correct</Button>}
        </div>
      )}
    </Entry>
  );
}
