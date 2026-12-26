"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Approve or reject one fact. Both are for good, so both ask first. The page and the assistant share it. */
export function DecideFact({ name, busy, disabled, onDecide }: {
  /** The fact as a sentence, so a list of these buttons can be told apart by ear. */
  name: string;
  busy: boolean;
  disabled: boolean;
  onDecide: (action: "approve" | "reject") => void;
}) {
  const [asking, setAsking] = useState<"approve" | "reject" | null>(null);
  return (
    <div className="flex flex-wrap gap-2">
      {asking ? (
        <>
          <p className="w-full text-sm text-foreground">{asking === "approve" ? "Approve it? It enters the memory and stays there." : "Reject it? It will not come back to this list."}</p>
          <Button size="sm" variant="secondary" autoFocus disabled={disabled} onClick={() => setAsking(null)}>Not yet</Button>
          <Button size="sm" variant={asking === "reject" ? "danger" : "primary"} loading={busy} disabled={disabled} onClick={() => onDecide(asking)} aria-label={`Yes, ${asking}: ${name}`}>Yes, {asking}</Button>
        </>
      ) : (
        <>
          <Button size="sm" data-approve disabled={disabled} onClick={() => setAsking("approve")} aria-label={`Approve: ${name}`}>Approve</Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setAsking("reject")} aria-label={`Reject: ${name}`}>Reject</Button>
        </>
      )}
    </div>
  );
}
