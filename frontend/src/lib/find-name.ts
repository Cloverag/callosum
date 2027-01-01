import type { GraphNodeData } from "@/lib/graph";

/**
 * Finds a name on the memory map, or a fact in its list, although it is half typed or misspelt. Runs in the browser over the
 * names the server already let this reader see, so it costs no request and can show nothing more.
 */

export type Findable = { node: GraphNodeData; /** Its name, then its other names. */ names: { text: string; words: string[] }[] };

const WHOLE: Record<string, string> = { ł: "l", ø: "o", đ: "d" }; // these do not come apart into a letter and a mark
/** Capitals and accents do not count: "zoe" finds "Zoë". Only Latin-style accents: a vowel sign in मीना is a letter of it. */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[łøđ]/g, (c) => WHOLE[c]);
export const wordsOf = (s: string) => plain(s).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** Written without spaces, so a given name stands in the middle of a "word". */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** Done once for each graph, not for each letter typed. */
export const findable = (nodes: GraphNodeData[]): Findable[] =>
  nodes.map((node) => ({ node, names: [node.label, ...(node.also ?? [])].map((n) => ({ words: wordsOf(n), text: wordsOf(n).join(" ") })) }));

/** Letters to add, drop, change or swap to get from `a` to the beginning of `b`; more than `most` is Infinity. */
function slips(a: string, b: string, most: number): number {
  let before: number[] = [];
  let row = Array.from({ length: Math.min(b.length, a.length + most) + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j < row.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    if (Math.min(...next) > most) return Infinity;
    [before, row] = [row, next];
  }
  const least = Math.min(...row);
  return least > most ? Infinity : least;
}

/** How well one typed word fits one word of a name: 1 is the same word, 0 is not at all. */
function fit(asked: string, word: string): number {
  if (word === asked) return 1;
  if (word.startsWith(asked)) return 0.9;
  if (word.includes(asked) && (asked.length > 2 || UNSPACED.test(asked))) return 0.7;
  // Short words are all alike: "cat" is one letter from "car". And a first letter is rarely wrong.
  const most = asked.length < 4 ? 0 : asked.length < 8 ? 1 : 2;
  if (most === 0 || (word[0] !== asked[0] && word[0] !== asked[1])) return 0;
  const wrong = slips(asked, word, most);
  return wrong === Infinity ? 0 : 0.6 - 0.1 * wrong;
}

/** Whether every typed word is among these words, or is like one of them. */
export const isLike = (words: string[], query: string) => wordsOf(query).every((a) => words.some((w) => fit(a, w) > 0));

/** The names that hold every typed word, best first. Equal ones: the better connected, then by name. */
export function findNames(all: Findable[], query: string, most = 5): GraphNodeData[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const phrase = asked.join(" ");
  return all
    .map(({ node, names }) => ({
      node,
      score: Math.max(...names.map(({ text, words }) => {
        let sum = 0;
        for (const a of asked) {
          const best = Math.max(0, ...words.map((w) => fit(a, w)));
          if (best === 0) return 0;
          sum += best;
        }
        return sum / asked.length + (text === phrase ? 1 : text.startsWith(phrase) ? 0.5 : 0);
      })),
    }))
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score || b.node.degree - a.node.degree || a.node.label.localeCompare(b.node.label))
    .slice(0, most)
    .map((f) => f.node);
}
