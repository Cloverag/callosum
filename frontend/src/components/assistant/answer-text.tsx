import type { ReactNode } from "react";

/** One star on each side of some words. Not "2 * 3 * 4", and not a star in the middle of a word. */
const ONE_STAR = /(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g;

/** "**Margin**" in the model's hand is a bold word here, and "*why*" a slanted one. Built from text nodes, so nothing in a reply can become markup. */
const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/g).flatMap((part, i): ReactNode[] =>
  i % 2 ? [<strong key={i} className="font-semibold">{part}</strong>]
    : part.split(ONE_STAR).map((p, n) => (n % 2 ? <em key={`${i}-${n}`}>{p}</em> : p)));

const ONE = "(?:sources?\\s*)?\\d{1,3}(?:†[\\w–-]+)?";
const CITED = new RegExp(`\\s*[\\[【](${ONE}(?:\\s*[,;]\\s*${ONE})*)[\\]】]`, "gi");

/** "【1†L9-L13】" and "[Source 2, Source 11]" are how some models write [1] and [2]. A number with no source in the list below points at nothing, and goes. */
export const plainMarks = (text: string, sources: number) =>
  text.replace(CITED, (_, inner: string) => {
    const numbers = [...new Set(inner.replace(/†[\w–-]+/g, "").match(/\d+/g)!.map(Number))].filter((n) => n > 0 && n <= sources);
    return numbers.length ? ` ${numbers.map((n) => `[${n}]`).join("")}` : "";
  }).replace(/((?:\[\d+\])+)(?: \1)+/g, "$1");

/** The whole reply without its marks, for the clipboard. */
export const plainText = (text: string, sources: number) => plainMarks(text, sources).replace(/\*\*(.+?)\*\*/g, "$1").replace(ONE_STAR, "$1").replace(/^#{1,4} /gm, "").replace(/^(\s*)[*-] /gm, "$1• ").replace(/[ \t]+$/gm, "");

/** A reply as paragraphs, headings and lists, from the few marks models use for them. */
export function AnswerText({ text, sources }: { text: string; /** How many are listed under it. */ sources: number }) {
  const blocks: { kind: "p" | "h" | "ul" | "ol"; from?: number; lines: string[] }[] = [];
  let open = false; // a list goes on over an empty line, a paragraph does not
  for (const raw of plainMarks(text, sources).split("\n")) {
    const line = raw.trim();
    const last = blocks.at(-1);
    const item = /^(?:[*•-]|(\d+)[.)]) +(.+)$/.exec(line);
    const heading = /^(?:#{1,4} +(.+?)|\*\*([^*]+)\*\*:?)$/.exec(line);
    if (!line) open = false;
    else if (heading) blocks.push({ kind: "h", lines: [(heading[1] ?? heading[2]).replace(/\*\*/g, "")] });
    else if (item) {
      const kind = item[1] ? "ol" : "ul";
      if (last?.kind === kind) last.lines.push(item[2]);
      else blocks.push({ kind, from: Number(item[1] ?? 1), lines: [item[2]] });
      open = true;
    } else if (last && open && last.kind !== "h") last.lines[last.lines.length - 1] += ` ${line}`;
    else {
      blocks.push({ kind: "p", lines: [line] });
      open = true;
    }
  }
  return (
    <div className="space-y-3">
      {blocks.map(({ kind, from, lines }, i) =>
        kind === "h" ? <h3 key={i} className="pt-1 font-semibold">{lines[0]}</h3>
        : kind === "p" ? <p key={i}>{bold(lines[0])}</p>
        : kind === "ul" ? <ul key={i} className="list-disc space-y-2 pl-5 marker:text-muted-foreground">{lines.map((l, n) => <li key={n}>{bold(l)}</li>)}</ul>
        : <ol key={i} start={from} className="list-decimal space-y-2 pl-5 marker:text-muted-foreground">{lines.map((l, n) => <li key={n}>{bold(l)}</li>)}</ol>)}
    </div>
  );
}
