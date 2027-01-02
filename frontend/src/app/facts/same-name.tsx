import { Button } from "@/components/ui/button";
import type { Fact } from "@/lib/facts";
import { nodeTypeLabel } from "@/lib/graph";

const and = new Intl.ListFormat("en");

/**
 * One name that the AI gave two types. The memory finds things by name, so a statement about it would be written
 * to both. Only a person can tell whether it is one thing. The page and the assistant share it.
 */
export function SameName({ fact, busy, onKeep }: { fact: Fact; busy: boolean; /** Absent for a reader who may not decide. */ onKeep?: () => void }) {
  const waiting = fact.twins.filter((t) => t.waiting.length > 0).map((t) => nodeTypeLabel(t.type));
  const approved = fact.twins.filter((t) => t.approved).map((t) => nodeTypeLabel(t.type));
  if (waiting.length + approved.length === 0) return null;
  const own = nodeTypeLabel(fact.type);
  return (
    <div role="note" aria-label={`Same name: ${fact.source}`} className="mt-3 max-w-prose rounded-(--radius-control) bg-warning-subtle px-3 py-2 text-sm text-warning-emphasis">
      {approved.length > 0 && <p>This name is already in the memory as {and.format(approved)}. Approve it here too, and a statement about it goes to both. If it is the same thing, reject this one.</p>}
      {waiting.length > 0 && <p>This name waits as {and.format([own, ...waiting])}. Approve both, and a statement about it goes to both. If it is one thing, keep one. What you leave out is kept under Rejected, and can be brought back.</p>}
      {waiting.length > 0 && onKeep && <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={onKeep} aria-label={`Keep only ${own}: ${fact.source}`}>Keep only {own}</Button>}
    </div>
  );
}
