"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Approve or reject one fact. Rejecting is for good, so it asks first. The page and the assistant share it. */
export function DecideFact({ name, busy, disabled, onDecide }: {
  /** The fact as a sentence, so a list of these buttons can be told apart by ear. */
  name: string;
  busy: boolean;
  disabled: boolean;
  onDecide: (action: "approve" | "reject") => void;
}) {
  const [doubting, setDoubting] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      {doubting ? (
        <>
          <p className="w-full text-sm text-foreground">Reject it? It will not come back to this list.</p>
          <Button size="sm" variant="secondary" autoFocus disabled={disabled} onClick={() => setDoubting(false)}>Keep it</Button>
          <Button size="sm" variant="danger" loading={busy} disabled={disabled} onClick={() => onDecide("reject")} aria-label={`Yes, reject: ${name}`}>Yes, reject</Button>
        </>
      ) : (
        <>
          <Button size="sm" data-approve loading={busy} disabled={disabled} onClick={() => onDecide("approve")} aria-label={`Approve: ${name}`}>Approve</Button>
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setDoubting(true)} aria-label={`Reject: ${name}`}>Reject</Button>
        </>
      )}
    </div>
  );
}
