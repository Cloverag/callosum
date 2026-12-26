import { Badge } from "@/components/ui/badge";
import { decisionState, type Decision } from "@/lib/decisions";
import { replacedBy, type GraphView } from "@/lib/graph";

/** How a decision stands, with what the memory says happened to it later. */
export function DecisionBadge({ decision, memory }: { decision: Decision; memory: GraphView | null | undefined }) {
  const { label, tone } = decisionState(decision, replacedBy(memory ?? null, decision.title) !== undefined);
  return <Badge tone={tone} className="whitespace-normal">{label}</Badge>;
}
