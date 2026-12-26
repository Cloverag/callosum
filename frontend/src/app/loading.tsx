import { ListLoading } from "@/components/ui/list-loading";
import { Skeleton } from "@/components/vendor/skeleton";

/** Shaped like the page that follows, so nothing changes twice. No title of its own: it would be read out as the page's name. */
export default function Loading() {
  return (
    <div className="page" aria-busy="true">
      <Skeleton className="h-10 w-56" />
      <Skeleton className="mt-3 h-5 w-96 max-w-full" />
      <div className="mt-16"><ListLoading what="the page" /></div>
    </div>
  );
}
