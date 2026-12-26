"use client";

import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { useAsk } from "@/components/assistant/ask-context";
import { Memo, type MemoLine } from "@/components/memo";

const QUICK = ["What needs me?", "What has the board decided?", "Who opposed a decision?"];

/** The day in one sentence, and the way to ask or do anything about it. */
export function AskHero({ brief, date, lines }: { brief: { lead: string; rest?: string } | null; date: string; lines: MemoLine[] }) {
  const ask = useAsk();
  const [text, setText] = useState("");

  return (
    <section aria-label="Today" className="relative rounded-(--radius-modal) bg-cover px-5 py-6 ring-1 ring-cover-raised ring-inset sm:px-8 sm:py-8 lg:py-6">
      <title>Today · Meridian</title>
      {/* Room for the sentence and the date from the start, so nothing below jumps when they arrive. */}
      <div className="relative min-h-33 sm:min-h-29 lg:min-h-22">
        {/* On a wide page the bar above says it. */}
        <p className="min-h-5 pr-20 text-sm text-cover-muted lg:hidden">{brief && date}</p>
        <h1 className="max-lg:mt-2 max-w-[24ch] text-[1.75rem] @max-3xl:pr-16 leading-[1.15] font-bold tracking-[-0.03em] text-balance text-cover-foreground sm:max-w-none sm:text-[2.75rem]">
          {brief?.lead ?? "Today"}
        </h1>
        {brief?.rest && <p className="mt-2 text-base text-cover-foreground">{brief.rest}</p>}
      </div>

      {/* On a small screen it stands in the corner by the date, and speaks under the headline. Gone while the panel, which has one too, stands beside the page. */}
      <Memo
        lines={lines}
        say={ask}
        small
        figure="absolute! top-4 right-4 @3xl:static!"
        bubble="static mt-4 w-full max-w-none empty:hidden @3xl:absolute @3xl:mt-0 @3xl:w-60 @3xl:top-auto @3xl:right-full @3xl:bottom-[12.5em] @3xl:mt-0"
        tail="before:-top-1.5 before:right-8 before:-rotate-45 @3xl:before:top-auto @3xl:before:bottom-3 @3xl:before:-right-1.5 @3xl:before:rotate-45"
        className="w-full text-[0.2rem] text-cover-foreground @max-3xl:static @3xl:absolute @3xl:right-8 @3xl:bottom-6 @3xl:w-fit @3xl:text-[0.625rem] xl:in-data-ask:hidden"
      />

      <form
        className="relative mt-5 flex max-w-3xl items-center @3xl:mr-60 xl:in-data-ask:mr-0 gap-2 rounded-(--radius-modal) bg-surface-raised p-2 pl-5 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ribbon"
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
          placeholder="Ask, or say what to do"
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

      <ul className="relative mt-3 flex flex-wrap gap-2 @3xl:mr-60 xl:in-data-ask:mr-0">
        {QUICK.map((q) => (
          <li key={q}>
            <button
              type="button"
              onClick={() => ask(q)}
              className="min-h-8 max-sm:min-h-11 rounded-(--radius-control) bg-cover-raised px-3 py-1.5 text-left text-sm text-cover-foreground transition-colors duration-(--duration-hover) hover:bg-cover-foreground hover:text-cover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ribbon"
            >
              {q}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
