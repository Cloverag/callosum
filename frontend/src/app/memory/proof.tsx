import { Passage } from "@/components/ui/passage";
import type { GraphEdgeData } from "@/lib/graph";

/** Relations that do not read as English once the underscores are gone. */
const VERB: Record<string, string> = {
  ABOUT: "is about",
  ALIAS_OF: "is another name for",
  DERIVED_FROM: "comes from",
  EVIDENCE_FOR: "is evidence for",
  MADE_IN: "was made in",
  PRESENTED_AT: "was presented at",
  REPORTED_IN: "was reported in",
};

/** `ASSIGNED_TO` reads as "assigned to". */
export const relation = (type: string) => VERB[type] ?? type.toLowerCase().replaceAll("_", " ");

/** An approved connection, as the words that prove it. */
export function Proof({ edge }: { edge: GraphEdgeData }) {
  const source = (
    <>
      <span className="font-medium text-foreground">{edge.sourceLabel} {relation(edge.relation)} {edge.targetLabel}.</span>{" "}
      <span className="break-words">From {edge.document}.</span>
    </>
  );
  // Two names merged by a person can carry no words.
  // Two names were merged by a person. The quote kept with it names one of them; it does not prove the merge.
  return edge.quote ? <Passage verified={edge.relation !== "ALIAS_OF"} quote={edge.quote} source={source} /> : <p className="text-xs text-muted-foreground">{source}</p>;
}
