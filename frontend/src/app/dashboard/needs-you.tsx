import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";
import { cn } from "@/lib/utils";

/** `undefined`: not this reader's to do. `null`: the count could not be read. */
export type ActionCounts = {
  overdue?: number | null;
  decisions: number | null;
  facts?: number | null;
  requests?: number | null;
  conflicts: number;
  meetings: number;
};

const ROWS: { key: keyof ActionCounts; label: string; href: string }[] = [
  { key: "overdue", label: "Chase overdue commitments", href: "/commitments" },
  { key: "decisions", label: "Approve decisions", href: "/decisions" },
  { key: "facts", label: "Approve facts", href: "/facts" },
  { key: "requests", label: "Answer access requests", href: "/people" },
  { key: "conflicts", label: "Settle duplicate names", href: "/entity-conflicts" },
  { key: "meetings", label: "Prepare meetings", href: "/calendar" },
];

/** Only what is waiting, or could not be counted. A row that says 0 is one more line to read past. */
export function NeedsYou({ counts }: { counts: ActionCounts | null }) {
  const waiting = counts && ROWS.filter((r) => counts[r.key] !== undefined && counts[r.key] !== 0);
  return (
    <Card>
      <h2 className="px-5 pt-5 text-sm font-semibold text-foreground sm:px-6">Needs you</h2>
      {waiting === null ? (
        <div className="space-y-4 px-6 pt-4 pb-6" aria-hidden>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-5 w-full" />)}
        </div>
      ) : waiting.length === 0 ? (
        <div className="px-5 pt-3 pb-6 sm:px-6">
          <p className="text-lg font-semibold text-foreground">All clear</p>
          <p className="mt-1 text-sm text-muted-foreground">Nothing is waiting for you.</p>
        </div>
      ) : (
        <ul className="mt-2 pb-2">
          {waiting.map(({ key, label, href }) => (
            <li key={key}>
              <Link
                href={href}
                className="flex items-baseline justify-between gap-4 px-5 py-2.5 text-sm text-foreground transition-colors duration-(--duration-hover) hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus sm:px-6"
              >
                {label}
                {counts![key] === null ? (
                  <span className="text-muted-foreground" title="Not counted: the list could not be read">—</span>
                ) : (
                  <span className={cn("text-lg font-semibold tabular-nums", key === "overdue" && "text-danger-emphasis")}>{counts![key]}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
