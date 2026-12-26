import { useRef } from "react";
import { decisionsApi, type Decision, type DecisionCreate, type DecisionOutcome } from "@/lib/decisions";

/**
 * Adds a decision and, where the board has settled it already, its outcome. These are two writes. When
 * the second is refused the decision is there, so pressing the button again only records the outcome.
 */
export function useAddDecision() {
  const made = useRef<Decision | null>(null);
  return async ({ new_status, ...decision }: Record<string, string | null>) => {
    made.current ??= await decisionsApi.create(decision as DecisionCreate);
    if (new_status) await decisionsApi.settle(made.current.id, new_status as DecisionOutcome, made.current.version);
    made.current = null;
  };
}
