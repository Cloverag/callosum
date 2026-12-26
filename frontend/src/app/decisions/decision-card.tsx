"use client";

import { ArrowRight, Quote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RecordHistory } from "@/components/record-history";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { cn, formatDate } from "@/lib/utils";
import {
  DECISION_STATUS_LABEL,
  DECISION_STATUS_TONE,
  STANCE_LABEL,
  STANCE_TONE,
  decisionsApi,
  isTerminal,
  stanceCount,
  supersededBy,
  type Decision,
} from "@/lib/decisions";
import { StanceBar } from "./stance-bar";


/**
 * One decision, with how the board landed on it and what was actually said.
 *
 * The quotes are the point. A decision without its stances is a claim; a decision
 * showing who supported it, who objected, and in their own words is a record. That
 * distinction is the product, so the comments are given real space rather than
 * being folded behind a disclosure.
 */
export function DecisionCard({
  decision,
  all,
  meetingTitle,
  meetingDate,
  onCorrect,
  onSettle,
  onReplace,
  onRevisit,
}: {
  decision: Decision;
  all: Decision[];
  meetingTitle?: string;
  /** When the board met. The day the record was typed in is not when it was decided. */
  meetingDate?: string | null;
  /** Absent when the reader may not change it, or nobody may any more. */
  onCorrect?: () => void;
  onSettle?: () => void;
  onReplace?: () => void;
  onRevisit?: () => void;
}) {
  const replacement = supersededBy(decision, all);
  const withComments = decision.stances.filter((s) => s.comment);

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            className={cn(
              "text-base font-semibold text-foreground",
              // A superseded decision is history, not current policy. Muting it is
              // the cheapest honest signal that the reader is looking at a record
              // rather than a live position.
              decision.status === "superseded" && "text-muted-foreground line-through decoration-1",
            )}
          >
            {decision.title}
          </h2>
          <p className="mt-1 text-xs text-subtle-foreground">
            {meetingTitle ?? "Meeting not found"}{meetingDate && ` · ${formatDate(meetingDate)}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {decision.sensitivity > 0 && <Badge>{SENSITIVITY_LABEL[decision.sensitivity]}</Badge>}
          <Badge tone={DECISION_STATUS_TONE[decision.status]}>
            {DECISION_STATUS_LABEL[decision.status]}
          </Badge>
        </div>
      </div>

      {decision.rationale && (
        <p className="mt-3 text-sm text-muted-foreground">{decision.rationale}</p>
      )}

      {/* Supersession is the reversal trail — the thing a founder reconstructing a
          decision most needs and least often has. It gets a real affordance. */}
      {replacement && (
        <a
          href={`#${replacement.id}`}
          className="mt-3 inline-flex items-center gap-1.5 rounded-[6px] text-xs text-accent-emphasis hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
        >
          {decision.status === "superseded" ? "Replaced by" : decision.status === "deferred" ? "Taken up again as" : "Replacement proposed:"} “{replacement.title}”
          <ArrowRight className="size-3" aria-hidden />
        </a>
      )}

      <StanceBar decision={decision} className="mt-4" />
      {decision.stances.length > 0 && decision.withheld_stances > 0 && (
        <p className="mt-2 text-xs text-subtle-foreground">{stanceCount(decision)}.</p>
      )}

      {withComments.length > 0 && (
        <ul className="mt-4 space-y-3 border-t border-border pt-4">
          {withComments.map((s) => (
            <li key={s.id} className="flex gap-3">
              <Quote className="mt-0.5 size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm text-foreground">{s.comment}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-subtle-foreground">
                  {/* The recorded name, always — `person_name` is what was minuted and
                      is permanent audit data. `board_member_id` (CP5a) resolves it to
                      a directory entry where one exists, but it is nullable forever,
                      so the name is what renders and the link is the enhancement. */}
                  <span>{s.person_name}</span>
                  <Badge tone={STANCE_TONE[s.stance]}>{STANCE_LABEL[s.stance]}</Badge>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!isTerminal(decision.status) && (
        <p className="mt-4 text-xs text-subtle-foreground">
          Open — can still be approved, rejected, or deferred.
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {onSettle && (
          <Button size="sm" onClick={onSettle}>
            Record outcome
          </Button>
        )}
        {onReplace && (
          <Button size="sm" variant="secondary" onClick={onReplace}>
            Replace
          </Button>
        )}
        {onRevisit && (
          <Button size="sm" variant="secondary" onClick={onRevisit}>
            Take up again
          </Button>
        )}
        {onCorrect && (
          <Button size="sm" variant="secondary" onClick={onCorrect}>
            Correct
          </Button>
        )}
        <RecordHistory
          key={decision.version}
          load={() => decisionsApi.history(decision.id)}
          labels={{ title: "Title", rationale: "Rationale" }}
        />
      </div>
    </Card>
  );
}
