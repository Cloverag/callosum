import Link from "next/link";
import { DocumentLink } from "@/components/ui/document-link";
import type { Decision } from "@/lib/decisions";
import { replacedBy, type GraphView } from "@/lib/graph";

/** An approved decision that a later one reversed still says "Approved". The documents know better, so the reader is told. */
export function ReplacedNote({ decision, all, memory }: { decision: Pick<Decision, "title" | "status">; all: Pick<Decision, "id" | "title">[]; memory: GraphView | null }) {
  const later = decision.status === "approved" ? replacedBy(memory, decision.title) : undefined;
  if (!later) return null;
  const record = all.find((d) => d.title === later.sourceLabel);
  return (
    <p className="mt-1 text-sm text-foreground">
      Later replaced by{" "}
      {record
        ? <Link href={`/decisions#${record.id}`} className="font-medium text-accent-emphasis focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{later.sourceLabel}</Link>
        : <span className="font-medium">{later.sourceLabel}</span>}
      . <DocumentLink id={later.documentId} at={later.id} of={later.sourceLabel}>See the source</DocumentLink>
    </p>
  );
}
