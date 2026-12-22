import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/vendor/skeleton";

/** A list page while its first request is out. The words are for a screen reader: grey bars say nothing. */
export function ListLoading({ what }: { what: string }) {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading {what}…</span>
      {[0, 1, 2].map((i) => (
        <Card key={i} className="p-6">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-3 h-3 w-1/4" />
          <Skeleton className="mt-5 h-2 w-full" />
        </Card>
      ))}
    </div>
  );
}
