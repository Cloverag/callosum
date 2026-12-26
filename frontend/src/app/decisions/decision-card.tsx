"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { ReplacedNote } from "@/components/replaced-note";
import { Stances } from "@/components/stances";
import { RecordHistory } from "@/components/record-history";
import { proofsOf, sentence, type GraphView } from "@/lib/graph";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { cn, formatDate } from "@/lib/utils";
import {
  DECISION_STATUS_LABEL,
  DECISION_STATUS_TONE,
  decisionsApi,
  supersededBy,
  type Decision,
} from "@/lib/decisions";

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
      <ReplacedNote decision={decision} all={all} memory={memory} />
      {decision.rationale && <RecordText className="mt-2">{decision.rationale}</RecordText>}
      <Stances decision={decision} memory={memory} />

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
