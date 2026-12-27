import { apiPost } from "@/lib/http";
import { sentence } from "@/lib/graph";
import { matching } from "@/lib/commands";
import { readableTitle } from "@/lib/utils";

/**
 * "Ask Meridian", over `POST /api/ask`.
 *
 * The server retrieves at this caller's clearance, answers, and counts what it withheld.
 * Each question stands alone: earlier turns are not sent.
 */

/** Mirrors `AskResponse` in `meridian/api/ask.py`. */
export type AssistantAnswer = {
  /** Written by a language model. Never render it as HTML: `AnswerText` builds it from text nodes. */
  text: string;
  /** True when no answer was given: nothing was found, or the reply was refused. */
  abstained: boolean;
  /** Matching sources above this caller's clearance. A count is all there is. Null when part of the search failed. */
  withheld: number | null;
  graph_facts: string[];
  /** Retrieved passages, in the order the answer's [1], [2] refer to. */
  evidence: { document_title: string; replaced: boolean }[];
};

export type Citation = { statement: string; quote: string };

/** "A —OPPOSED→ B", as a sentence. */
const readable = (fact: string) => {
  const [, from, type, to] = /^([\s\S]+?) —([A-Z_]+)→ ([\s\S]+)$/.exec(fact) ?? [];
  return type ? `${sentence(from, type, to)}.` : fact;
};

/**
 * The approved relationships behind an answer that bear on the question, best first, each with its quote.
 * The server hands over all it read round the names in the question, which can be the whole graph.
 *
 * The API renders a fact as `A —REL→ B  (evidence: "…")`. Chains of facts ("path: …")
 * carry no quote of their own and repeat facts already listed, so they are left out.
 */
export function citationsOf(answer: AssistantAnswer, question: string): Citation[] {
  const all = answer.graph_facts.flatMap((fact) => {
    const match = /^([\s\S]*?) {2}\(evidence: "([\s\S]*)"\)$/.exec(fact);
    // Two names a person merged: their quote names one of them, and proves nothing about the question.
    return match && !match[1].includes("—ALIAS_OF→") ? [{ statement: readable(match[1]), quote: match[2] }] : [];
  });
  return matching(question, all.map((c) => ({ ...c, words: `${c.statement} ${c.quote}` })), all.length).map(({ statement, quote }) => ({ statement, quote }));
}

export type Source = { title: string; replaced: boolean; numbers: number[] };

/**
 * Each document once, with every passage number the answer may cite it by. A replaced
 * document and its newer version often share a title, and are listed apart.
 */
export function sourcesOf(answer: AssistantAnswer): Source[] {
  const sources: Source[] = [];
  answer.evidence.forEach(({ document_title, replaced }, i) => {
    const title = readableTitle(document_title);
    const known = sources.find((s) => s.title === title && s.replaced === replaced);
    if (known) known.numbers.push(i + 1);
    else sources.push({ title, replaced, numbers: [i + 1] });
  });
  return sources;
}

export const assistantApi = {
  ask: (question: string): Promise<AssistantAnswer> => apiPost<AssistantAnswer>("/ask", { question }),
};
