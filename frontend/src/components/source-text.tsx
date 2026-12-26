"use client";

import { useEffect, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { documentsApi } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import { marksIn, paragraphs, type Mark, type Paragraph } from "@/lib/source-text";
import { cn } from "@/lib/utils";

/** A document's own words, with the ones on record under the highlighter. A mark carries the ids of what it proves, so a link can land on it. */
export function SourceText({ blocks, marks, className }: { blocks: Paragraph[]; marks: Mark[]; className?: string }) {
  return (
    <div className={cn("space-y-4 font-record text-[1.0625rem] leading-[1.65] break-words whitespace-pre-line text-foreground", className)}>
      {blocks.map((p) => {
        const parts: React.ReactNode[] = [];
        let at = 0;
        for (const m of marks) {
          const from = m.start - p.start;
          if (from < 0 || from >= p.text.length) continue;
          const [first, ...rest] = m.ids;
          parts.push(p.text.slice(at, from), (
            <mark key={first} id={first || undefined} className="mark-found scroll-mt-8 bg-transparent text-inherit focus:outline-2 focus:outline-offset-2 focus:outline-focus">
              {rest.map((id) => <span key={id} id={id} />)}
              {p.text.slice(from, m.end - p.start)}
            </mark>
          ));
          at = m.end - p.start;
        }
        if (/^[-*_]{3,}$/.test(p.text)) return <hr key={p.start} className="border-border" />;
        const rest = p.text.slice(at);
        // "PRIYA: I did." is a transcript, and who speaks is what a reader looks for.
        const who = /^[A-Z][A-Z .'’-]{0,30}:(?=\s)/.exec(typeof parts[0] === "string" ? parts[0] : rest)?.[0];
        if (who && typeof parts[0] === "string") parts[0] = parts[0].slice(who.length);
        return <p key={p.start}>{who && <b className="font-sans text-sm font-semibold">{who}</b>}{parts}{who && parts.length === 0 ? rest.slice(who.length) : rest}</p>;
      })}
    </div>
  );
}

/** One sentence of a document, with the name it was read for marked in it. */
export const SourceLine = ({ line, words, className }: { line: string; words: string; className?: string }) =>
  <SourceText className={className} blocks={[{ start: 0, text: line }]} marks={marksIn(line, [{ id: "", quote: words }])} />;

/** The lines round some words, opened on request: a quote is judged by what was said before and after it. */
export function LinesAround({ documentId, words }: { documentId: string; words: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <Button size="sm" variant="ghost" className="-ml-3 max-sm:-ml-2" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the lines round it" : "Read the lines round it"}</Button>
      {open && <Lines documentId={documentId} words={words} />}
    </div>
  );
}

function Lines({ documentId, words }: { documentId: string; words: string }) {
  const [read, setRead] = useState<{ text?: string; failed?: string } | null>(null);
  useEffect(() => {
    let live = true;
    documentsApi.text(documentId).then((text) => live && setRead({ text }), (e) => live && setRead({ failed: serverMessage(asApiError(e)) }));
    return () => {
      live = false;
    };
  }, [documentId]);

  if (!read) return <p role="status" className="mt-2 text-sm text-muted-foreground">Opening the document…</p>;
  if (read.text === undefined) return <p role="alert" className="mt-2 text-sm text-danger-emphasis">The document did not open. {read.failed}</p>;
  const marks = marksIn(read.text, [{ id: `around-${documentId}`, quote: words }]);
  if (marks.length === 0) return <p className="mt-2 text-sm text-muted-foreground">These words were not found in the document.</p>;
  const all = paragraphs(read.text);
  if (all.length === 1 && !/[.!?]\s/.test(all[0].text)) return <p className="mt-2 text-sm text-muted-foreground">That one sentence is the whole document.</p>;
  const i = all.findIndex((p) => marks[0].start < p.start + p.text.length);
  return <SourceText className="mt-2 max-w-prose rounded-(--radius-control) border border-border bg-surface p-4" blocks={all.slice(Math.max(0, i - 1), i + 2)} marks={marks} />;
}
