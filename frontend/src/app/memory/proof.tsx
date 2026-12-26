import { Passage } from "@/components/ui/passage";
import { sentence, type GraphEdgeData } from "@/lib/graph";

/** An approved connection, as the words that prove it. */
export function Proof({ edge }: { edge: GraphEdgeData }) {
  const source = (
    <>
      <span className="font-medium text-foreground">{sentence(edge.sourceLabel, edge.relation, edge.targetLabel)}.</span>{" "}
      <span className="break-words">From {edge.document}.</span>
    </>
  );
  // Two names were merged by a person. The quote kept with it names one of them; it does not prove the merge.
  return edge.quote ? <Passage verified={edge.relation !== "ALIAS_OF"} quote={edge.quote} source={source} /> : <p className="text-xs text-muted-foreground">{source}</p>;
}
