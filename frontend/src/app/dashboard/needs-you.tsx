import { RecordLink } from "@/components/ui/record-link";
import { AlarmClock, CalendarCheck, CalendarDays, Combine, Gavel, Highlighter, ListTodo, UserPlus, Vote, type LucideIcon } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";
import { cn } from "@/lib/utils";

/** `undefined`: not this reader's to do. `null`: the count could not be read. */
export type ActionCounts = {
  overdue?: number | null;
  /** Resolutions this director has not voted on, and open decisions they took no position on. */
  votes?: number | null;
  positions?: number | null;
  decisions?: number | null;
  /** Passed decisions with neither work nor a reason for none. */
  work?: number | null;
  facts?: number | null;
  requests?: number | null;
  conflicts?: number | null;
  meetings: number | null;
  /** Over, and never closed. */
  unclosed?: number | null;
};

const ROWS: { key: keyof ActionCounts; label: string; href: string; icon: LucideIcon }[] = [
  { key: "votes", label: "Vote on resolutions", href: "/resolutions", icon: Vote },
  { key: "positions", label: "Say where you stand", href: "/decisions", icon: Gavel },
  { key: "overdue", label: "Chase overdue commitments", href: "/commitments", icon: AlarmClock },
  { key: "decisions", label: "Record outcomes", href: "/decisions", icon: Gavel },
  { key: "work", label: "Give passed decisions their work", href: "/decisions?status=approved", icon: ListTodo },
  { key: "facts", label: "Approve facts", href: "/facts", icon: Highlighter },
  { key: "requests", label: "Answer access requests", href: "/people", icon: UserPlus },
  { key: "conflicts", label: "Settle duplicate names", href: "/entity-conflicts", icon: Combine },
  { key: "meetings", label: "Prepare meetings", href: "/prepare", icon: CalendarDays },
  { key: "unclosed", label: "Close past meetings", href: "/meetings", icon: CalendarCheck },
];

/** The first thing in each count, by name, and where it is. */
export type FirstOf = Partial<Record<keyof ActionCounts, { what: string; href: string; /** The first few, each with its own link. */ each?: { what: string; href: string }[] }>>;

const row = "flex flex-1 items-center gap-4 px-5 py-3.5 text-base font-medium text-foreground sm:px-6";
const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus";

/** Only what is waiting, or could not be counted. A row that says 0 is one more line to read past. */
export function NeedsYou({ counts, first = {}, more = false, steps = [] }: { /** What a new company still has to put in. */ steps?: { href: string; label: string; why: string }[]; counts: ActionCounts | null; first?: FirstOf; /** Something is listed for this reader elsewhere on the page. */ more?: boolean }) {
  const canEdit = useCanEdit();
  const waiting = counts && ROWS.filter((r) => counts[r.key] !== undefined && counts[r.key] !== 0);
  return (
    <Card className="flex flex-col overflow-hidden">
      <h2 className="px-5 pt-5 pb-3 text-lg sm:pt-6 font-semibold text-foreground sm:px-6">Needs you</h2>
      {waiting === null ? (
        <div className="space-y-6 px-6 pt-4 pb-6" aria-hidden>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      ) : waiting.length === 0 && steps.length === 0 ? (
        <div className="px-5 pt-3 pb-6 sm:px-6">
          <p className="text-lg font-semibold text-foreground">All clear</p>
          <p className="mt-1 text-sm text-muted-foreground">{more ? "Nothing else is waiting for you." : "Nothing is waiting for you."}</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-col divide-y divide-border border-t border-border">
          {waiting.map(({ key, label, href, icon: Icon }) => {
            const named = first[key];
            const inner = (
              <>
                <Icon className={cn("size-5 shrink-0 text-accent-emphasis", key === "overdue" && "text-danger-emphasis")} aria-hidden />
                <span className="mr-auto min-w-0">
                  <span className="block">{key === "meetings" && !canEdit ? "Read before a meeting" : label}</span>
                  {named && <span className={cn("mt-0.5 block text-sm font-normal break-words text-muted-foreground", key === "overdue" && "text-danger-emphasis")}>{named.what}</span>}
                </span>
                {counts![key] === null ? (
                  <span className="text-muted-foreground" title="Not counted: the list could not be read">—</span>
                ) : (
                  <span className={cn("text-xl font-bold tabular-nums", key === "overdue" && "text-danger-emphasis")}>{counts![key]}</span>
                )}
              </>
            );
            return (
              <li key={key} className={cn("flex flex-1", named?.each && "flex-col")}>
                {named?.each ? (
                  <>
                    <div className={row}>{inner}</div>
                    <ul className="-mt-2 pr-5 pb-3 pl-14 text-sm sm:pl-15">
                      {named.each.map((e) => (
                        <li key={e.href}>
                          <RecordLink href={e.href} className={`inline-block py-1 break-words text-accent-emphasis underline-offset-4 hover:underline ${focus}`}>{e.what}</RecordLink>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <RecordLink href={named?.href ?? href} className={`${row} transition-colors duration-(--duration-hover) hover:bg-surface-alt ${focus}`}>
                    {inner}
                  </RecordLink>
                )}
              </li>
            );
          })}
          {steps.map(({ href, label, why }) => (
            <li key={href} className="flex flex-1">
              <RecordLink href={href} className={`${row} transition-colors duration-(--duration-hover) hover:bg-surface-alt ${focus}`}>
                <span className="min-w-0">
                  <span className="block text-accent-emphasis">{label}</span>
                  <span className="mt-0.5 block text-sm font-normal text-muted-foreground">{why}</span>
                </span>
              </RecordLink>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
