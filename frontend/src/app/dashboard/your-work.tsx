import Link from "next/link";
import { Card } from "@/components/ui/card";
import { todayLocal, type MyCommitment } from "@/lib/commitments";

const link = "break-words underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
const SHOWN = 5;

/** Why it is listed, in words. */
function why(reason: MyCommitment["reasons"][number], due: string | null) {
  if (reason === "due_soon") {
    const days = Math.round((Date.parse(due!) - Date.parse(todayLocal())) / 86_400_000);
    return days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`;
  }
  return { overdue: "Overdue", blocked: "Blocked", changed: "Changed by somebody else", decision_replaced: "Its decision was replaced", decision_dropped: "Its decision was turned down or withdrawn" }[reason];
}

/** The reader's own open work that wants a look. With none, nothing is drawn. */
export function YourWork({ items }: { items: MyCommitment[] }) {
  if (items.length === 0) return null;
  return (
    <Card className="mt-6 px-5 py-5 sm:px-6">
      <h2 className="text-lg font-semibold text-foreground">Your commitments</h2>
      <ul className="mt-2 divide-y divide-border">
        {items.slice(0, SHOWN).map((c) => (
          <li key={c.id} className="py-2.5">
            <Link href={`/commitments#${c.id}`} className={`${link} inline-block py-0.5 text-base font-semibold text-accent-emphasis`}>{c.title}</Link>
            <p className={`text-sm ${c.reasons.includes("overdue") ? "text-danger-emphasis" : "text-foreground"}`}>{c.reasons.map((r) => why(r, c.due_date)).join(". ")}</p>
            {/* None when the decision is above the reader's clearance. */}
            {c.decision_title && (
              <p className="text-sm text-muted-foreground">
                Decision: <Link href={`/decisions/${c.decision_id}`} className={`${link} inline-block py-0.5 underline`}>{c.decision_title}</Link>
              </p>
            )}
          </li>
        ))}
      </ul>
      {items.length > SHOWN && (
        <Link href="/commitments" className={`${link} inline-block py-1 text-sm text-accent-emphasis`}>{items.length - SHOWN} more in Commitments</Link>
      )}
    </Card>
  );
}
