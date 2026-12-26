import { matching, readCommand, type ViewId } from "./commands";
import type { Decision } from "./decisions";

const DECIDED = "What has the board decided, and who approved it?";
const OPPOSED = "Who opposed a decision, and what was their reason?";
const REVERSED = "Which earlier decisions were later reversed, and why?";
const NEEDS = "What needs me?";
const LATE = "Show overdue commitments";
const NEXT = "When is the next board meeting?";
const PREPARE = "Prepare for the next meeting";

/** What usually follows each list. */
const AFTER: Record<ViewId, string[]> = {
  needs: [LATE, NEXT, DECIDED],
  commitments: [NEEDS, NEXT, DECIDED],
  decisions: [OPPOSED, REVERSED, LATE],
  facts: [NEEDS, DECIDED, "Add a document"],
  meeting: [PREPARE, LATE, NEEDS],
  decided: [OPPOSED, REVERSED, LATE],
  opposed: [REVERSED, DECIDED, LATE],
  reversed: [OPPOSED, DECIDED, NEEDS],
  outcome: [LATE, REVERSED, OPPOSED],
  help: [],
};
const ANY = [DECIDED, OPPOSED, REVERSED, NEEDS, LATE, NEXT];

const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Three things worth asking next. Made from what was just asked and from the decisions this reader may
 * see, not by the AI, so they cost nothing, name only what is on the record, and are there when the AI is not.
 */
export function nextQuestions(asked: string[], decisions: Decision[], replacedBy: (title: string) => string | undefined, canEdit: boolean): string[] {
  const said = asked.at(-1) ?? "";
  const command = readCommand(said);
  const view = command?.kind === "view" ? command.view : null;
  // The decision this was about: named in the question, or the first that the list just showed.
  const [named] = matching(said, decisions.map((d) => ({ d, title: d.title, words: `${d.title} ${d.rationale ?? ""}` })), 1);
  const shown = view === "opposed" ? decisions.find((d) => d.stances.some((s) => s.stance === "OPPOSED"))
    : view === "reversed" ? decisions.find((d) => d.status === "superseded" || replacedBy(d.title))
    : view === "decided" ? decisions.find((d) => d.status === "approved")
    : undefined;
  const about = shown ?? (command === null || view === "outcome" ? named?.d : undefined);
  const later = about && replacedBy(about.title);
  const own = about ? [
    later && `Why did the board decide “${later}”?`,
    `What came of “${about.title}”?`,
    `Why did the board decide “${about.title}”?`,
  ].filter((q) => !!q) as string[] : [];

  const offered: string[] = [];
  // Two about the decision at most, so there is always a way on from it.
  for (const q of [...own.filter((q) => !asked.some((a) => same(a, q))).slice(0, 2), ...(view ? AFTER[view] : []), ...ANY]) {
    if (offered.length === 3) break;
    if (!canEdit && /^(?:Add|Prepare)/.test(q)) continue;
    if (![...asked, ...offered].some((a) => same(a, q))) offered.push(q);
  }
  // A long talk uses them all up. The question just asked is still never offered again.
  for (const q of ANY) if (offered.length < 3 && !offered.includes(q) && !same(q, said)) offered.push(q);
  return offered;
}
