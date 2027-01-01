import { Button } from "@/components/ui/button";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";

/** Under a list that is not all there yet: how much of it is shown, and the way to the rest. */
export function ShowMore({ shown, total, busy, error, onMore }: { shown: number; total: number; busy: boolean; error: ApiError | null; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <p role="status" className="text-sm text-muted-foreground tabular-nums">Showing {shown.toLocaleString("en")} of {total.toLocaleString("en")}</p>
      <Button size="sm" variant="secondary" loading={busy} onClick={onMore}>Show more</Button>
      {error && <p role="alert" className="text-sm text-danger-emphasis">{serverMessage(error)}</p>}
    </div>
  );
}
