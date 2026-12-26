import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Entry } from "@/components/ui/entry";
import { Skeleton } from "@/components/vendor/skeleton";
import { formatDate } from "@/lib/utils";
import { DECISION_STATUS_LABEL, DECISION_STATUS_TONE, stanceCount, type Decision } from "@/lib/decisions";
import type { Meeting } from "@/lib/meetings";

export function RecentDecisions({ decisions, meetings }: { decisions: Decision[] | null; meetings: Meeting[] | null }) {
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-4 px-5 pt-5 sm:px-6">
        <h2 className="text-sm font-semibold text-foreground">Recent decisions</h2>
        <Link href="/decisions" className="text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          All decisions
        </Link>
      </div>
      {decisions === null ? (
        <div className="space-y-5 p-6" aria-hidden>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-5 w-full" />)}
        </div>
      ) : decisions.length === 0 ? (
        <p className="px-5 pt-3 pb-6 text-sm text-muted-foreground sm:px-6">No decisions yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {decisions.map((d) => {
            const met = meetings?.find((m) => m.id === d.meeting_id)?.scheduled_start;
            return (
              <li key={d.id}>
                <Entry
                  className="py-4"
                  margin={<>{met && <span>{formatDate(met)}</span>}<Badge tone={DECISION_STATUS_TONE[d.status]}>{DECISION_STATUS_LABEL[d.status]}</Badge></>}
                >
                  <Link href={`/decisions#${d.id}`} className="font-semibold break-words text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                    {d.title}
                  </Link>
                  <p className="mt-0.5 text-sm text-muted-foreground">{stanceCount(d)}</p>
                </Entry>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
