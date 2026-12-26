import { PAGES } from "@/lib/pages";

/**
 * What the panel can do without the AI. Fixed phrases, read here and never guessed: anything that
 * is not plainly one of them is a question, and goes to the model. A form is only opened; a person
 * still fills it in and saves it.
 */
export type FormId = "commitment" | "decision" | "meeting" | "notes" | "document";
export type ViewId = "needs" | "commitments" | "decisions" | "facts" | "meeting" | "decided" | "opposed" | "reversed" | "help";
export type Command =
  | { kind: "form"; form: FormId; title: string; /** All that followed the name, which may hold a day and an hour. */ rest?: string }
  | { kind: "view"; view: ViewId }
  | { kind: "go"; href: string; label: string }
  /** Plainly asked for, and not something this can do. Said, rather than sent to the AI to fail at. */
  | { kind: "cannot"; why: string };

// "Meeting notes" before "meeting": the longer name wins.
const FORMS: [FormId, RegExp][] = [
  ["commitment", /^(?:commitment|action item|action|task|to-?do)s?\b/i],
  ["decision", /^decisions?\b/i],
  ["notes", /^(?:meeting )?(?:notes|transcript)\b/i],
  ["meeting", /^(?:board )?meeting\b/i],
  ["document", /^(?:document|file|memo)s?\b/i],
];
// Made on a page of their own, which has what they need around them.
const MADE_ON_A_PAGE: [RegExp, string][] = [
  [/^resolutions?\b/i, "/resolutions"],
  [/^minutes\b/i, "/minutes"],
  [/^(?:board )?packs?\b/i, "/packs"],
  [/^(?:board member|person|people)\b/i, "/people"],
];

const SEE = "(?:(?:show|list|see|view|open)(?: me)? )?(?:(?:all|the|my|our|open|overdue|outstanding|recent|latest|last) )*";
const VIEWS: [ViewId, RegExp][] = [
  // Questions the record answers by itself: no model is needed to list who opposed what.
  ["decided", /^what (?:has|did) (?:the|our|my) board (?:decided?|approved?)(?:,? and who (?:approved|decided|supported) (?:it|them|what))?$/i],
  ["opposed", /^who (?:has )?(?:opposed|objected to|voted against|disagreed with) (?:a|any|the|our|which|what)? ?decisions?(?:,? and (?:what was their reason|why))?$/i],
  ["reversed", /^(?:which|what) (?:earlier |past |old )?decisions (?:were|have been|got) (?:later )?(?:reversed|replaced|changed|overturned)(?:,? and why)?$/i],
  ["needs", /^(?:what(?:'s| is)? (?:needs (?:me|doing|my attention)|waiting(?: for me)?)|what (?:do i need to|should i) do(?: next| today| now)?|my to-?do list)$/i],
  ["commitments", new RegExp(`^(?:${SEE}(?:commitments|actions|action items|tasks)|(?:what(?:'s| is) |what are we |(?:show|list|see)(?: me)? (?:what(?:'s| is) )?(?:everything )?)(?:overdue|late|outstanding|still open)|who (?:owes|is late|has overdue)(?: what)?)$`, "i")],
  ["decisions", new RegExp(`^${SEE}decisions$`, "i")],
  ["facts", /^(?:(?:show|list|see|review|approve|check)(?: me)? )?(?:(?:the|new|waiting) )*facts(?: to approve| waiting)?$/i],
  ["meeting", /^(?:(?:when|what)(?:'s| is) |show(?: me)? )?(?:the |our |my )?next (?:board )?meeting$/i],
  ["help", /^(?:help|what can you do)$/i],
];

export function readCommand(text: string): Command | null {
  const said = text
    .trim()
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[?.!]+$/, "")
    .replace(/^(?:please|can you|could you|i want to|i need to|let's) /i, "");

  const made = /^(?:add|create|record|log|make|new|draft|write|schedule|plan|book|upload|paste) (?:(?:a|an|the|my|our|new|some|next) )*(.+)$/i.exec(said);
  if (made) {
    for (const [form, name] of FORMS) {
      if (!name.test(made[1])) continue;
      const rest = made[1].replace(name, "").trim();
      // "Add a commitment to send the forecast" names it. "Schedule a meeting for March" does not.
      const titled = form === "commitment" || form === "decision" ? /^(?:[:,-]|to |that |called |about )?\s*(.*)$/i : /^(?::|called )\s*(.*)$/i;
      const title = titled.exec(rest)?.[1] ?? "";
      return { kind: "form", form, title: title.charAt(0).toUpperCase() + title.slice(1), ...(form === "meeting" && rest && { rest }) };
    }
    const page = MADE_ON_A_PAGE.find(([name]) => name.test(made[1]))?.[1];
    if (page) return go(page);
  }

  if (/^(?:prepare|get (?:me |us )?ready|prep|help me (?:prepare|get ready))(?: me| us)? (?:for )?(?:(?:the|our|my|a) )?(?:next )?(?:board )?meeting$/i.test(said)) return go("/prepare");
  if (/^(?:mark|close|complete|finish|update) .*\b(?:commitment|action|task|done|complete|completed)$/i.test(said)) return { kind: "view", view: "commitments" };
  if (/^(?:e-?mail|send|forward|message|text|call|notify|remind|ping|slack) /i.test(said)) {
    return { kind: "cannot", why: "Meridian cannot send messages yet. “Show overdue commitments” gives you a reminder to copy and send yourself." };
  }
  if (/^(?:delete|remove|erase) /i.test(said)) return { kind: "cannot", why: "Nothing on the record is deleted. Open it and correct or replace it, and the earlier version is kept." };

  if (/^(?:who(?:'s| is| are)? (?:is |are )?(?:on|in) (?:the|my|our) board|(?:show|list)(?: me)? (?:the |my |our )?board members)$/i.test(said)) return go("/people");

  const view = VIEWS.find(([, phrase]) => phrase.test(said))?.[0];
  if (view) return { kind: "view", view };

  const place = /^(?:open|go to|take me to|show(?: me)?) (?:(?:the|my|our) )?(.+?)(?: page)?$/i.exec(said)?.[1].toLowerCase();
  const page = place && PAGES.find((p) => p.label.toLowerCase() === place || p.href === `/${place}` || p.href === OTHER_NAMES[place]);
  return page ? go(page.href) : null;
}

const OTHER_NAMES: Record<string, string> = {
  home: "/dashboard", "institutional memory": "/memory", "prepare meeting": "/prepare", "meeting notes": "/notes", packs: "/packs", facts: "/facts",
};

const go = (href: string): Command => ({ kind: "go", href, label: PAGES.find((p) => p.href === href)?.label ?? href });

// Words in every question about a board, which would match every record.
const COMMON = new Set("what when where which that this with from have does were they them their there about board meeting decision decided decide approved who's into been than then your ours".split(" "));

/** "Pricing" and "price" are one word here, as are "rejected" and "reject". */
const stem = (word: string) => word.replace(/(?:ing|ed|es|e|s)$/, "");

/** The records that share the most words with a question, best first. For when there is no AI to ask. */
export function matching<T extends { words: string }>(question: string, records: T[], most = 5): T[] {
  const asked = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((w) => !COMMON.has(w));
  return records
    .map((r) => ({ r, hits: asked.filter((w) => r.words.toLowerCase().includes(stem(w))).length }))
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, most)
    .map(({ r }) => r);
}
