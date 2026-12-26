"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { isStale, reloadIfStale } from "@/lib/stale-page";
import { MemoFlat } from "@/components/memo";
import { PageHeader } from "@/components/ui/page-header";

/** A page that threw while rendering. The menu around it still works. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // The one place the browser keeps it: there is no error reporting here.
    console.error("Route render failed:", error);
    reloadIfStale(error);
  }, [error]);

  return (
    <div className="page">
      <PageHeader
        title="This page could not be shown"
        description="Something in it broke. Nothing you saved has been changed, and the other pages still work."
      />
      <MemoFlat className="mt-8 h-20 w-auto" />
      <Button className="mt-6" onClick={isStale(error) ? () => window.location.reload() : reset}>Try again</Button>
      {error.digest && <p className="mt-6 text-xs text-muted-foreground">If you report it, give this reference: {error.digest}</p>}
    </div>
  );
}
