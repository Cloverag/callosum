import { Skeleton } from "@/components/vendor/skeleton";

/** Shaped like a page, so that little moves when the real one arrives. */
export default function Loading() {
  return (
    <div className="page" aria-busy="true" aria-live="polite">
      <title>Loading · Meridian</title>
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="mt-3 h-4 w-96 max-w-full" />
      <Skeleton className="mt-8 h-96 w-full rounded-(--radius-card)" />
    </div>
  );
}
