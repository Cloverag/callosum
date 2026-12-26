"use client";

import { useId, useState } from "react";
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
  /** The one that was pressed, which has the focus again after "Not yet". */
  const [was, setWas] = useState<"approve" | "reject" | null>(null);
  const id = useId();
  function ask(action: "approve" | "reject" | null) {
    setWas(asking);
    setAsking(action);
  }
  return (
    <div
      className="flex flex-wrap gap-2"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !asking || disabled) return;
        e.preventDefault(); // it answers this question, and does not close what is round it
        ask(null);
      }}
    >
      {asking ? (
        <>
          <p id={id} className="w-full text-sm text-foreground">{asking === "approve" ? "Approve it? It enters the memory and stays there." : "Reject it? It will not come back to this list."}</p>
          {/* Keyed, or React would reuse the button that stood here, and the focus with it. */}
          <Button key="no" size="sm" variant="secondary" autoFocus aria-describedby={id} disabled={disabled} onClick={() => ask(null)}>Not yet</Button>
          <Button key="yes" size="sm" variant={asking === "reject" ? "danger" : "primary"} loading={busy} disabled={disabled} onClick={() => onDecide(asking)} aria-label={`Yes, ${asking}: ${name}`}>Yes, {asking}</Button>
        </>
      ) : (
        <>
          <Button key="approve" size="sm" data-approve autoFocus={was === "approve"} disabled={disabled} onClick={() => ask("approve")} aria-label={`Approve: ${name}`}>Approve</Button>
          <Button key="reject" size="sm" variant="secondary" autoFocus={was === "reject"} disabled={disabled} onClick={() => ask("reject")} aria-label={`Reject: ${name}`}>Reject</Button>
        </>
      )}
    </div>
  );
}
