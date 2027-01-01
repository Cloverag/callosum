import Link from "next/link";
import { Card } from "@/components/ui/card";
import { useFirst } from "@/components/ui/show-first";
import { DECISION_NOTE } from "@/lib/commitments";
import type { Change, PackReview } from "@/lib/packs";
import { formatDate, formatDay } from "@/lib/utils";

const link = "break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

const STATUS_WORDS = { completed: "Completed", cancelled: "Cancelled", blocked: "Blocked", started: "Started", reopened: "Reopened", new: "New" };

export function changeWords({ what, from, to }: Change): string {
  if (what === "owner") return `Owner changed from ${from ?? "nobody on record"} to ${to ?? "nobody on record"}`;
  if (what === "due_date") {
    if (!from) return to ? `Due date set to ${formatDay(to)}` : "Due date changed";
    return to ? `Due date moved from ${formatDay(from)} to ${formatDay(to)}` : `Due date removed, it was ${formatDay(from)}`;
  }
  if (what === "title") return `Title changed from “${from}” to “${to}”`;
  if (what === "team") return `Team changed from ${from ?? "none"} to ${to ?? "none"}`;
  if (what === "detail") return "Detail changed";
  return STATUS_WORDS[what];
}

/** Under an open commitment: where it came from, and the last thing said about it. */
export function FromTheRecord({ commitment: c }: { commitment: PackReview["open_commitments"][number] }) {
  return (
    <>
      {c.decision_title && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          From the decision <Link href={`/decisions/${c.decision_id}`} className={link}>{c.decision_title}</Link>
          {DECISION_NOTE[c.decision_status!] && <span className="font-medium text-warning-emphasis">. {DECISION_NOTE[c.decision_status!]}</span>}
        </p>
      )}
      {c.last_update_at && (
        <p className="mt-0.5 text-xs break-words text-muted-foreground">Last update {formatDate(c.last_update_at)}: {c.last_update_note}</p>
      )}
    </>
  );
}

/** What happened to commitments since the board last met. Nothing when it has not met before. */
export function SinceLastMeeting({ review }: { review: PackReview }) {
  const [shown, more] = useFirst(review.changed_commitments ?? []);
  if (!review.changed_since) return null;
  const hidden = review.changed_commitments_withheld;
  return (
    <Card className="mt-6">
      <section aria-labelledby="since-heading" className="px-5 py-5 sm:px-6">
        <h2 id="since-heading" className="text-lg font-semibold text-foreground">Since the last meeting</h2>
        <p className="mt-1 text-sm text-muted-foreground">The last one was on {formatDate(review.changed_since)}.</p>
        {review.changed_commitments.length === 0 && hidden === 0 && <p className="mt-2 text-sm text-muted-foreground">No commitment changed.</p>}
        {review.changed_commitments.length > 0 && (
          <ul className="mt-2 divide-y divide-border">
            {shown.map((c) => (
              <li key={c.id} className="py-3 text-sm">
                <p className="font-semibold"><Link href={`/commitments#${c.id}`} className={link}>{c.title}</Link></p>
                <ul className="text-foreground">
                  {c.changes.map((change, i) => <li key={i} className="break-words">{changeWords(change)}</li>)}
                </ul>
                <p className="text-muted-foreground">
                  {c.owner_name ?? "Owner not in the visible directory"}{c.decision_title && <>, from the decision <Link href={`/decisions/${c.decision_id}`} className={link}>{c.decision_title}</Link></>}
                </p>
              </li>
            ))}
          </ul>
        )}
        {more}
        {hidden > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {hidden} {hidden === 1 ? "changed commitment is" : "changed commitments are"} above your clearance.
          </p>
        )}
      </section>
    </Card>
  );
}
