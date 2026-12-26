import { DocumentLink } from "@/components/ui/document-link";
import { Passage } from "@/components/ui/passage";
import { sentence, type GraphEdgeData } from "@/lib/graph";

/** An approved connection, as the words that prove it. */
export function Proof({ edge, here = false, found = true }: { edge: GraphEdgeData; /** Under the name of the document, which need not be said again. */ here?: boolean; /** False once the document was read and does not hold these words. */ found?: boolean }) {
  const source = (
    <>
      <span className="font-medium text-foreground">{sentence(edge.sourceLabel, edge.relation, edge.targetLabel)}.</span>
      {!here && <> From <DocumentLink id={edge.documentId} at={edge.id}>{edge.document}</DocumentLink>.</>}
    </>
  );
  // Two names were merged by a person. The quote kept with it names one of them; it does not prove the merge.
  return edge.quote ? <Passage verified={found && edge.relation !== "ALIAS_OF"} quote={edge.quote} source={source} /> : <p className="text-xs text-muted-foreground">{source}</p>;
}
