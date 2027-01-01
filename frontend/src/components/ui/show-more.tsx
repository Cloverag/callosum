import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";

/** Under a list that is not all there yet: how much of it is shown, and the way to the rest. */
export function ShowMore({ shown, total, busy, error, onMore }: { shown: number; total: number; busy: boolean; error: ApiError | null; onMore: () => void }) {
  const [used, setUsed] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  const all = shown >= total;
  // The last press takes the button away: whoever pressed it by keyboard keeps a place, and hears that this was all.
  useEffect(() => {
    if (busy || !pressed.current) return;
    pressed.current = false;
    if (all) status.current?.focus();
  }, [busy, all]);
  if (all && !used) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <p ref={status} tabIndex={-1} role="status" className="text-sm text-muted-foreground tabular-nums">Showing {shown.toLocaleString("en")} of {total.toLocaleString("en")}</p>
      {!all && <Button size="sm" variant="secondary" loading={busy} onClick={() => { pressed.current = true; setUsed(true); onMore(); }}>Show more</Button>}
      {error && <p role="alert" className="text-sm text-danger-emphasis">{serverMessage(error)}</p>}
    </div>
  );
}
