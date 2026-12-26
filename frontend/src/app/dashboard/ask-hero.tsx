"use client";

import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { useAsk } from "@/components/assistant/ask-context";
import { MeridianMark } from "@/components/meridian-mark";

const QUICK = ["What needs me?", "What has the board decided, and who approved it?", "Who opposed a decision, and what was their reason?"];

/** The day in one sentence, and the way to ask or do anything about it. */
export function AskHero({ brief, date }: { brief: { lead: string; rest?: string } | null; date: string }) {
  const ask = useAsk();
  const [text, setText] = useState("");

  return (
    <section aria-label="Today" className="relative overflow-hidden rounded-(--radius-modal) bg-cover px-5 py-7 sm:px-10 sm:py-10">
      <title>Today · Meridian</title>
      <MeridianMark className="pointer-events-none absolute -right-20 -top-60 size-[26rem] hidden stroke-[0.12] @4xl:block text-cover-muted opacity-50" />
      {/* Room for the sentence and the date from the start, so nothing below jumps when they arrive. */}
      <div className="relative min-h-33 sm:min-h-29">
        <p className="min-h-5 text-sm text-cover-muted">{brief && date}</p>
        <h1 className="mt-2 max-w-[24ch] text-[1.75rem] leading-[1.15] font-bold tracking-[-0.03em] text-balance text-cover-foreground sm:max-w-none sm:text-[2.75rem]">
          {brief?.lead ?? "Today"}
        </h1>
        {brief?.rest && <p className="mt-2 text-base text-cover-foreground">{brief.rest}</p>}
      </div>

      <form
        className="relative mt-6 flex max-w-3xl items-center gap-2 rounded-(--radius-modal) bg-surface-raised p-2 pl-5 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ribbon"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          ask(text);
          setText("");
        }}
      >
        <input
          value={text}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          aria-label="Ask about your board, or say what to do"
          placeholder="Ask about your board, or say what to do"
          // The box around it wears the ring.
          className="h-11 min-w-0 flex-1 bg-transparent text-base text-ellipsis text-foreground outline-0 placeholder:text-muted-foreground"
        />
        <button
          type="submit"
          aria-label="Ask"
          className="grid size-11 shrink-0 place-items-center rounded-(--radius-control) bg-accent text-accent-foreground transition-colors duration-(--duration-hover) hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
        >
          <ArrowUp className="size-5" aria-hidden />
        </button>
      </form>

      <ul className="relative mt-4 flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <li key={q}>
            <button
              type="button"
              onClick={() => ask(q)}
              className="min-h-8 rounded-(--radius-control) bg-cover-raised px-3 py-1.5 text-left text-sm text-cover-foreground transition-colors duration-(--duration-hover) hover:bg-cover-foreground hover:text-cover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ribbon"
            >
              {q}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
