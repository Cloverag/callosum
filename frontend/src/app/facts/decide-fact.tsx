"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Approve or reject one fact. Both are for good, so both ask first. The page and the assistant share it. */
export function DecideFact({ name, busy, disabled, onDecide }: {
  /** The fact as a sentence, so a list of these buttons can be told apart by ear. */
  name: string;
  busy: boolean;
  disabled: boolean;
  /** `reason` is only ever given for a rejection, and only when one was typed. */
  onDecide: (action: "approve" | "reject", reason?: string) => void;
}) {
  const [asking, setAsking] = useState<"approve" | "reject" | null>(null);
  /** The one that was pressed, which has the focus again after "Not yet". */
  const [was, setWas] = useState<"approve" | "reject" | null>(null);
  const [reason, setReason] = useState("");
  const id = useId();
  const yes = (action: "approve" | "reject") =>
    action === "reject" && reason.trim() ? onDecide(action, reason.trim()) : onDecide(action);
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
          {asking === "reject" && <ReasonField value={reason} onChange={setReason} disabled={disabled} onEnter={() => yes("reject")} />}
          {/* Keyed, or React would reuse the button that stood here, and the focus with it. */}
          <Button key="no" size="sm" variant="secondary" autoFocus aria-describedby={id} disabled={disabled} onClick={() => ask(null)}>Not yet</Button>
          <Button key="yes" size="sm" variant={asking === "reject" ? "danger" : "primary"} loading={busy} disabled={disabled} onClick={() => yes(asking)} aria-label={`Yes, ${asking}: ${name}`}>Yes, {asking}</Button>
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

/** Why it was turned down, for whoever looks at it later. Nobody has to say. */
export function ReasonField({ value, onChange, disabled, onEnter }: { value: string; onChange: (reason: string) => void; disabled?: boolean; onEnter: () => void }) {
  return (
    <label className="flex w-full max-w-md flex-col gap-1 text-sm text-muted-foreground">
      Why? (optional)
      <Input value={value} maxLength={1000} disabled={disabled} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && onEnter()} />
    </label>
  );
}
