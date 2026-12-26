import Link from "next/link";
import { AlarmClock, CalendarCheck, CalendarDays, Combine, Gavel, Highlighter, UserPlus, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";
import { cn } from "@/lib/utils";

/** `undefined`: not this reader's to do. `null`: the count could not be read. */
export type ActionCounts = {
  overdue?: number | null;
  decisions: number | null;
  facts?: number | null;
  requests?: number | null;
  conflicts: number | null;
  meetings: number | null;
  /** Over, and never closed. */
  unclosed?: number | null;
};

const ROWS: { key: keyof ActionCounts; label: string; href: string; icon: LucideIcon }[] = [
  { key: "overdue", label: "Chase overdue commitments", href: "/commitments", icon: AlarmClock },
  { key: "decisions", label: "Record outcomes", href: "/decisions", icon: Gavel },
  { key: "facts", label: "Approve facts", href: "/facts", icon: Highlighter },
  { key: "requests", label: "Answer access requests", href: "/people", icon: UserPlus },
  { key: "conflicts", label: "Settle duplicate names", href: "/entity-conflicts", icon: Combine },
  { key: "meetings", label: "Prepare meetings", href: "/prepare", icon: CalendarDays },
  { key: "unclosed", label: "Close past meetings", href: "/meetings", icon: CalendarCheck },
];

/** The first thing in each count, by name, and where it is. */
export type FirstOf = Partial<Record<keyof ActionCounts, { what: string; href: string }>>;

/** Only what is waiting, or could not be counted. A row that says 0 is one more line to read past. */
export function NeedsYou({ counts, first = {}, urgent }: { counts: ActionCounts | null; first?: FirstOf; /** What the day turns on, which goes to the top. */ urgent?: keyof ActionCounts }) {
  const waiting = counts && ROWS.filter((r) => counts[r.key] !== undefined && counts[r.key] !== 0).sort((a, b) => Number(b.key === urgent) - Number(a.key === urgent));
  return (
    <Card className="flex flex-col overflow-hidden">
      <h2 className="px-5 pt-5 pb-3 text-lg sm:pt-6 font-semibold text-foreground sm:px-6">Needs you</h2>
      {waiting === null ? (
        <div className="space-y-6 px-6 pt-4 pb-6" aria-hidden>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      ) : waiting.length === 0 ? (
        <div className="px-5 pt-3 pb-6 sm:px-6">
          <p className="text-lg font-semibold text-foreground">All clear</p>
          <p className="mt-1 text-sm text-muted-foreground">Nothing is waiting for you.</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-col divide-y divide-border border-t border-border">
          {waiting.map(({ key, label, href, icon: Icon }) => (
            <li key={key} className="flex flex-1">
              <Link
                href={first[key]?.href ?? href}
                className="flex flex-1 items-center gap-4 px-5 py-3.5 text-base font-medium text-foreground transition-colors duration-(--duration-hover) hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus sm:px-6"
              >
                <Icon className={cn("size-5 shrink-0 text-accent-emphasis", key === "overdue" && "text-danger-emphasis")} aria-hidden />
                <span className="mr-auto min-w-0">
                  <span className="block">{label}</span>
                  {first[key] && <span className={cn("mt-0.5 block text-sm font-normal break-words text-muted-foreground", key === "overdue" && "text-danger-emphasis")}>{first[key].what}</span>}
                </span>
                {counts![key] === null ? (
                  <span className="text-muted-foreground" title="Not counted: the list could not be read">—</span>
                ) : (
                  <span className={cn("text-xl font-bold tabular-nums", key === "overdue" && "text-danger-emphasis")}>{counts![key]}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
