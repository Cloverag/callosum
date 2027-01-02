"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/lib/utils";

/** Meridian sends nothing, so it hands over the words: the reader pastes them where they talk to this person. */
export function CopyReminder({ title, decision, owner, due, restricted }: { title: string; decision?: string | null; owner: string; due: string; /** Not everybody may read it, so the words name nothing, as in the e-mail. */ restricted: boolean }) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");
  async function copy() {
    const text = `Hi ${owner.split(" ")[0]}, a reminder from our board commitments: ${restricted ? "one of yours" : `“${title}”${decision ? ` (from the decision “${decision}”)` : ""}`} was due on ${formatDay(due)}. Is it done, or when will it be?`;
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("ready"), 2500);
  }
  return (
    <>
      <Button size="sm" onClick={copy} aria-label={state === "ready" ? `Copy reminder for ${owner}: ${title}` : undefined}>
        {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {state === "copied" ? "Copied" : state === "failed" ? "Copy was refused" : "Copy reminder"}
      </Button>
      <span role="status" className="sr-only">{state === "copied" ? "Reminder copied." : state === "failed" ? "The browser refused the copy." : ""}</span>
    </>
  );
}
