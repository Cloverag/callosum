import { apiPost } from "@/lib/http";
import { readableTitle } from "@/lib/utils";

/**
 * "Ask Meridian", over `POST /api/ask`.
 *
 * The server retrieves at this caller's clearance, answers, and counts what it withheld.
 * Each question stands alone: earlier turns are not sent.
 */

/** Mirrors `AskResponse` in `meridian/api/ask.py`. */
export type AssistantAnswer = {
  /** Written by a language model. Plain text: never render it as markup. */
  text: string;
  /** True when no answer was given: nothing was found, or the reply was refused. */
  abstained: boolean;
  /** Matching sources above this caller's clearance. A count is all there is. */
  withheld: number;
  graph_facts: string[];
  /** Retrieved passages, in the order the answer's [1], [2] refer to. */
  evidence: { document_title: string; replaced: boolean }[];
};

export type Citation = { statement: string; quote: string };

/**
 * The approved relationships behind an answer, each with its quote.
 *
 * The API renders a fact as `A —REL→ B  (evidence: "…")`. Chains of facts ("path: …")
 * carry no quote of their own and repeat facts already listed, so they are left out.
 */
export function citationsOf(answer: AssistantAnswer): Citation[] {
  return answer.graph_facts.flatMap((fact) => {
    const match = /^([\s\S]*?) {2}\(evidence: "([\s\S]*)"\)$/.exec(fact);
    return match ? [{ statement: match[1], quote: match[2] }] : [];
  });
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
