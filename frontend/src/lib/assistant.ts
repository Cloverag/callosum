import { ApiError, apiPostLines } from "@/lib/http";
import { sentence } from "@/lib/graph";
import { plainMarks } from "@/components/assistant/answer-text";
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
  evidence: { document_id: string | null; document_title: string; replaced: boolean }[];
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

/** The numbers the reply really carries, [1] and [2]. None: it says nothing that a source backs, often that it found nothing. */
export const citedIn = ({ text, evidence }: AssistantAnswer) =>
  new Set([...plainMarks(text, evidence.length).matchAll(/\[(\d+)\]/g)].map(([, n]) => Number(n)));

export type Source = { id: string | null; title: string; replaced: boolean; numbers: number[] };

/**
 * Each document the answer cites, once, with every number it is cited by: of what was only looked through, the
 * reader learns nothing, and a title can say more than they asked for. A replaced
 * document and its newer version often share a title, and are listed apart.
 */
export function sourcesOf(answer: AssistantAnswer): Source[] {
  const sources: Source[] = [];
  const cited = citedIn(answer);
  answer.evidence.forEach(({ document_id: id, document_title, replaced }, i) => {
    if (!cited.has(i + 1)) return;
    const title = readableTitle(document_title);
    const known = sources.find((s) => s.id === id && s.title === title && s.replaced === replaced);
    if (known) known.numbers.push(i + 1);
    else sources.push({ id, title, replaced, numbers: [i + 1] });
  });
  return sources;
}

/** How far an answer is, and what there is of it. Each step is told by the server when it begins. */
export type Writing = {
  /** What is being looked up. None until that is worked out. */
  names?: string[];
  /** How many passages it may cite. None until they are found. */
  passages?: number;
  text: string;
};

/** What is being done right now, in one line. Only what the server said: a made-up step would be a lie about the wait. */
export function doing({ names, passages, text }: Writing): string {
  if (text) return "Writing the answer";
  if (!names) return "Working out what to look for";
  const [first, second, ...more] = names;
  const about = second ? `${first}${more.length ? "," : " and"} ${second}${more.length ? ` and ${more.length} more` : ""}` : first;
  if (passages === undefined) return about ? `Looking up ${about}` : "Searching your documents";
  if (passages === 0) return "Checking what was found";
  return `Reading ${passages} passage${passages === 1 ? "" : "s"}${about ? ` about ${about}` : ""}`;
}

/** Mirrors `_lines` in `meridian/api/ask.py`. */
type Line =
  | { type: "searching"; names: string[] }
  | { type: "reading"; passages: number; facts: number }
  | { type: "text"; text: string }
  | ({ type?: "answer" } & AssistantAnswer)
  | { type: "error"; status: number; code: string; detail: string };

export const assistantApi = {
  /**
   * `onWriting` hears the answer grow. What is returned replaces it, and may differ: the server checks the
   * whole reply only once it is whole.
   */
  async ask(question: string, onWriting: (so: Writing) => void, signal?: AbortSignal): Promise<AssistantAnswer> {
    const so: Writing = { text: "" };
    for await (const line of apiPostLines<Line>("/ask", { question }, signal)) {
      if (line.type === "error") throw new ApiError(line.status, line.code, line.detail);
      if (line.type === "searching") so.names = line.names;
      else if (line.type === "reading") so.passages = line.passages;
      else if (line.type === "text") so.text += line.text;
      else return line;
      onWriting({ ...so });
    }
    throw new ApiError(502, "http_error", "The answer broke off.");
  },
};
