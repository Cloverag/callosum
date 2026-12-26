const GLYPHS: [string, string][] = [["'‘’ʼ", "['‘’ʼ]"], ['"“”', '["“”]'], ["-‐‑–—", "[-‐‑–—]"], ["…", "(?:…|\\.\\.\\.)"]];
const glyph = (ch: string) => GLYPHS.find(([like]) => like.includes(ch))?.[1] ?? ch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Spaces, or one line break: never a blank line, or two people's words could join into one quote. */
const GAP = "(?:[ \\t\\r]*\\n[ \\t\\r]*(?!\\n)|[ \\t\\r]+)";

/** Where words stand in a text, as strictly as the engine looked for them (`callosum/ingest.py`, `locate`). */
export function findWords(text: string, words: string): [number, number] | null {
  const tokens = words.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const pattern = tokens.map((t) => [...t].map(glyph).join("")).join(GAP);
  // As whole words first, so that "Ana" is not marked inside "Banana".
  const at = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu").exec(text) ?? new RegExp(pattern, "iu").exec(text);
  return at && [at.index, at.index + at[0].length];
}

export type Mark = { /** Everything that these words prove. */ ids: string[]; start: number; end: number };
export type Paragraph = { start: number; text: string };

export function paragraphs(text: string): Paragraph[] {
  const out: Paragraph[] = [];
  let at = 0;
  for (const block of text.split(/(\n[ \t\r]*\n)/)) {
    const words = block.trim();
    if (words) out.push({ start: at + block.indexOf(words), text: words });
    at += block.length;
  }
  return out;
}

/** One mark for words that overlap, in the order they stand. What was not found is left out. */
export function marksIn(text: string, quotes: { id: string; quote: string }[]): Mark[] {
  const found = quotes.flatMap(({ id, quote }) => {
    const at = findWords(text, quote);
    return at ? [{ ids: [id], start: at[0], end: at[1] }] : [];
  }).sort((a, b) => a.start - b.start);
  const out: Mark[] = [];
  for (const m of found) {
    const last = out.at(-1);
    if (last && m.start < last.end) {
      last.ids.push(...m.ids);
      last.end = Math.max(last.end, m.end);
    } else out.push(m);
  }
  return out;
}
