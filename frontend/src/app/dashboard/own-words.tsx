import Link from "next/link";
import { useCanEdit } from "@/components/session-gate";
import { Card } from "@/components/ui/card";
import { DocumentLink } from "@/components/ui/document-link";
import { Passage } from "@/components/ui/passage";
import { Skeleton } from "@/components/vendor/skeleton";
import type { ApprovedFact } from "@/lib/insights";

/** What the product is for: an approved fact, shown as the words that prove it. */
export function OwnWords({ facts, names = 0 }: { facts: ApprovedFact[] | null; /** Approved names. Without a sentence between two of them there are no words to show. */ names?: number }) {
  const [lead, ...rest] = facts ?? [];
  const canEdit = useCanEdit();
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold text-foreground">In the board’s own words</h2>
        {lead && <p className="text-xs text-muted-foreground">Marked words were found, letter for letter, in the source.</p>}
      </div>
      {facts === null ? (
        <div className="mt-6 space-y-4" aria-hidden>
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-4/5" />
          <Skeleton className="h-4 w-2/5" />
        </div>
      ) : !lead && names > 0 && canEdit ? (
        <p className="mt-4 max-w-prose text-sm text-muted-foreground">
          {names === 1 ? "One name is" : `${names} names are`} on record so far. <Link href="/facts" className="text-accent-emphasis underline underline-offset-2">Approve a fact</Link> that
          connects two of them, and the words that prove it appear here.
        </p>
      ) : !lead ? (
        <p className="mt-4 max-w-prose text-sm text-muted-foreground">
          {canEdit ? <>No facts are approved yet. <Link href="/documents" className="text-accent-emphasis underline underline-offset-2">Add a document</Link>, approve
          what is found in it, and the words that prove each fact appear here.</>
            : "There is no approved fact that you can read yet. Once there is, the words that prove it appear here."}
        </p>
      ) : (
        <>
          <Passage verified drawn size="lead" className="mt-5" quote={lead.quote} source={<Fact {...lead} />} />
          {rest.length > 0 && (
            <ul className="mt-8 space-y-6 border-t border-border pt-6">
              {rest.slice(0, 1).map((f) => (
                <li key={f.id}><Passage verified quote={f.quote} source={<Fact {...f} />} /></li>
              ))}
            </ul>
          )}
          <Link href="/memory" className="mt-6 inline-block text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            See everything on record
          </Link>
        </>
      )}
    </Card>
  );
}

function Fact({ id, statement, source, documentId }: ApprovedFact) {
  return <><span className="font-medium text-foreground">{statement}</span> From <DocumentLink id={documentId} at={id}>{source}</DocumentLink>.</>;
}
