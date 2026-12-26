"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";

/** Left for `AppShell`, which puts the keyboard back on the page after the reload. */
export const RETRIED = "meridian.retried";

// shortcut: reloads the whole page, so an open chat is lost; pass a retry in when that matters
function retry() {
  try {
    sessionStorage.setItem(RETRIED, "1");
  } catch { /* the page still loads again */ }
  window.location.reload();
}

/**
 * What a surface shows when its data could not be loaded.
 *
 * Extracted from `resolutions/page.tsx`, which was the only page that handled a failed
 * request. The other seven logged an unhandled rejection and sat on their loading
 * skeleton forever — which reads to a user as "still loading", not as "this failed".
 *
 * **The rule this encodes: a failed request is not an empty result.**
 * `.catch(() => setItems([]))` is the tempting one-liner and it is wrong. It renders
 * "no meetings match these filters" — a confident statement about the data — when the
 * truth is that we do not know what the data is. That is the same class of error as
 * printing an unmeasured number as though it had been counted.
 *
 * The three cases are distinguished because they need different actions from the
 * reader: choose a workspace, sign in again, or tell someone the server is unhappy.
 * That distinction now lives in `lib/error-text.ts` — it is the one place a
 * server-supplied string becomes text, so the policy is changeable in one edit (#157).
 */
export function LoadFailed({ what, error }: { what: string; error: ApiError }) {
  const unreached = error.status === 0;
  useEffect(() => {
    if (!unreached) return;
    // Back on the network. Not over an open form or chat, whose words a reload would lose.
    const back = () => document.querySelector("[role=dialog], aside [data-ask]") || retry();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [unreached]);
  return (
    <Card role="alert" className="p-6">
      <p className="text-base font-semibold text-foreground">{what} could not be loaded.</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {serverMessage(error)}
      </p>
      <Button variant="secondary" className="mt-4" onClick={retry}>
        {error.isUnauthenticated ? "Sign in" : "Try again"}
      </Button>
    </Card>
  );
}

/**
 * Normalises anything thrown by a fetch into an `ApiError`.
 *
 * A network failure rejects with a `TypeError`, not an `ApiError`, so a surface that
 * assumed the latter would crash while handling the crash. Code `0` marks "never
 * reached the server", which is a different thing from any status the server returned.
 */
export function asApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, "network", "Could not reach the server.");
}
