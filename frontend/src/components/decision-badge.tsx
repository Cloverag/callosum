import { Badge } from "@/components/ui/badge";
import { decisionState, type Decision } from "@/lib/decisions";
import { replacedBy, type GraphView } from "@/lib/graph";

/** How a decision stands, with what the memory says happened to it later. A passed one may have been replaced since, so it is not called passed before the memory was read. */
export function DecisionBadge({ decision, memory }: { decision: Pick<Decision, "title" | "status">; memory: GraphView | null | undefined }) {
  if (memory === undefined && decision.status === "approved") return <span role="status" className="text-muted-foreground">Checking…</span>;
  // It could not be read, and "Passed" alone would say that it still stands.
  if (memory === null && decision.status === "approved") return <Badge className="whitespace-normal">Passed when recorded</Badge>;
  const { label, tone } = decisionState(decision, replacedBy(memory ?? null, decision.title) !== undefined);
  return <Badge tone={tone} className="whitespace-normal">{label}</Badge>;
}
