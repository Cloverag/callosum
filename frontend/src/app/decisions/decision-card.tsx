"use client";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { Monogram } from "@/components/ui/monogram";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { RecordHistory } from "@/components/record-history";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { cn, formatDate } from "@/lib/utils";
import {
  DECISION_STATUS_LABEL,
  DECISION_STATUS_TONE,
  STANCE_LABEL,
  decisionsApi,
  stanceCount,
  supersededBy,
  type Decision,
  type Stance,
} from "@/lib/decisions";

const STANCE_TONE: Record<Stance, BadgeTone> = { SUPPORTED: "success", APPROVED: "success", OPPOSED: "danger", REQUESTED: "warning" };

/** "2 for, 1 against". Each person's own position is listed under it. */
function whereTheyStood(d: Decision): string {
  if (d.stances.length === 0) return stanceCount(d);
  const count = (...of: Stance[]) => d.stances.filter((s) => of.includes(s.stance)).length;
  return [
    [count("SUPPORTED", "APPROVED"), "for"],
    [count("OPPOSED"), "against"],
    [count("REQUESTED"), "asked for changes"],
    [d.withheld_stances, "more above your clearance"],
  ].filter(([n]) => n).map((part) => part.join(" ")).join(", ");
}

/** One decision: what was settled, why, and what each person said. */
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

  return (
    <Entry
      margin={
        <>
          {meetingDate && <span>{formatDate(meetingDate)}</span>}
          <Badge tone={DECISION_STATUS_TONE[decision.status]}>{DECISION_STATUS_LABEL[decision.status]}</Badge>
          {decision.sensitivity > 0 && <Badge>{SENSITIVITY_LABEL[decision.sensitivity]}</Badge>}
          <span className="max-w-full break-words">{meetingTitle ?? "Meeting not found"}</span>
        </>
      }
    >
      <h2
        className={cn(
          "text-lg font-semibold leading-snug break-words text-foreground",
          // History, not what the board holds today.
          decision.status === "superseded" && "text-muted-foreground line-through decoration-1",
        )}
      >
        {decision.title}
      </h2>
      {replacement && (
        <a
          href={`#${replacement.id}`}
          className="inline-block py-0.5 text-sm font-medium break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {decision.status === "superseded" ? "Replaced by" : decision.status === "deferred" ? "Taken up again as" : "Replacement proposed:"} “{replacement.title}”
        </a>
      )}
      {decision.rationale && <RecordText className="mt-2">{decision.rationale}</RecordText>}

      <p className="mt-3 text-sm text-muted-foreground">{whereTheyStood(decision)}</p>
      {decision.stances.length > 0 && (
        <ul className="mt-3 space-y-4">
          {decision.stances.map((s) => {
            // The name as it was minuted, even where the directory now spells it another way.
            const who = (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-foreground">{s.person_name}</span>
                <Badge tone={STANCE_TONE[s.stance]}>{STANCE_LABEL[s.stance]}</Badge>
              </span>
            );
            return (
              <li key={s.id} className="flex max-w-[36rem] gap-3">
                <Monogram name={s.person_name} />
                {s.comment
                  ? <Passage verified={false} quote={s.comment} source={who} className="min-w-0" />
                  : <p className="self-center text-xs">{who}</p>}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {onSettle && <Button size="sm" variant="secondary" onClick={onSettle}>Record outcome</Button>}
        {onReplace && <Button size="sm" variant="secondary" onClick={onReplace}>Replace</Button>}
        {onRevisit && <Button size="sm" variant="secondary" onClick={onRevisit}>Take up again</Button>}
        {onCorrect && <Button size="sm" variant="ghost" onClick={onCorrect}>Correct</Button>}
        <RecordHistory
          key={decision.version}
          load={() => decisionsApi.history(decision.id)}
          labels={{ title: "Title", rationale: "Rationale" }}
        />
      </div>
    </Entry>
  );
}
