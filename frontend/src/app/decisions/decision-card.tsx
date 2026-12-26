"use client";

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { Monogram } from "@/components/ui/monogram";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { RecordHistory } from "@/components/record-history";
import { isProved, proofsOf, sentence, type GraphView } from "@/lib/graph";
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
  memory,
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
  /** The approved facts, where they could be read. A stance they prove wears the highlighter. */
  memory: GraphView | null;
  /** Absent when the reader may not change it, or nobody may any more. */
  onCorrect?: () => void;
  onSettle?: () => void;
  onReplace?: () => void;
  onRevisit?: () => void;
}) {
  const replacement = supersededBy(decision, all);
  const proofs = proofsOf(memory, decision.title);
  const onRecord = new Set(decision.stances.map((s) => s.person_name));
  // Somebody spoke for or against it in a document, and the board's own record does not say so.
  const alsoSaid = proofs.filter((e) => ["SUPPORTED", "OPPOSED", "APPROVED"].includes(e.relation) && !onRecord.has(e.sourceLabel));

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
      actions={
        <>
          {onSettle && <Button size="sm" variant="secondary" onClick={onSettle} aria-label={`Record outcome: ${decision.title}`}>Record outcome</Button>}
          {onReplace && <Button size="sm" variant="secondary" onClick={onReplace} aria-label={`Replace: ${decision.title}`}>Replace</Button>}
          {onRevisit && <Button size="sm" variant="secondary" onClick={onRevisit} aria-label={`Take up again: ${decision.title}`}>Take up again</Button>}
          {onCorrect && <Button size="sm" variant="ghost" onClick={onCorrect} aria-label={`Correct: ${decision.title}`}>Correct</Button>}
          <RecordHistory
            of={decision.title}
            key={decision.version}
            load={() => decisionsApi.history(decision.id)}
            labels={{ title: "Title", rationale: "Rationale" }}
          />
        </>
      }
      aside={
        <div>
          <h3 className="text-sm font-semibold text-foreground">{whereTheyStood(decision)}</h3>
          {decision.stances.length > 0 && (
            <ul className="mt-3 space-y-5">
              {decision.stances.map((s) => {
                // What the record left out, the approved facts may hold: the same person, the same position, their words.
                const proof = proofs.find((e) => (s.comment ? isProved([e], s.comment) : e.sourceLabel === s.person_name && e.relation === s.stance));
                const words = s.comment ?? proof?.quote;
                // The name as it was minuted, even where the directory now spells it another way.
                const who = (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium text-foreground">{s.person_name}</span>
                    <Badge tone={STANCE_TONE[s.stance]}>{STANCE_LABEL[s.stance]}</Badge>
                    {proof && <DocumentLink id={proof.documentId} at={proof.id}>See the source</DocumentLink>}
                  </span>
                );
                return (
                  <li key={s.id} className="flex max-w-[36rem] gap-3">
                    <Monogram name={s.person_name} />
                    {words
                      ? <Passage verified={proof !== undefined} quote={words} source={who} className="min-w-0" />
                      : <p className="self-center text-xs">{who}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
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

      {alsoSaid.length > 0 && (
        <details className="mt-3">
          <summary className="w-fit cursor-pointer py-1 text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {alsoSaid.length} more {alsoSaid.length === 1 ? "person" : "people"} in the transcript, not on this record
          </summary>
          <ul className="mt-3 space-y-5">
            {alsoSaid.map((e) => (
              <li key={e.id}><Passage verified quote={e.quote} source={<>{sentence(e.sourceLabel, e.relation, e.targetLabel)}. From <DocumentLink id={e.documentId} at={e.id}>{e.document}</DocumentLink>.</>} /></li>
            ))}
          </ul>
        </details>
      )}
    </Entry>
  );
}
