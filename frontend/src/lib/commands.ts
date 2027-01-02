import { PAGES } from "@/lib/pages";

/**
 * What the panel can do without the AI. Fixed phrases, read here and never guessed: anything that
 * is not plainly one of them is a question, and goes to the model. A form is only opened; a person
 * still fills it in and saves it.
 */
export type FormId = "commitment" | "decision" | "meeting" | "notes" | "document";
export type ViewId = "needs" | "commitments" | "late" | "decisions" | "facts" | "meeting" | "decided" | "opposed" | "reversed" | "outcome" | "met" | "owes" | "run" | "help";
export type Command =
  | { kind: "form"; form: FormId; title: string; /** All that followed the name, which may hold a day and an hour. */ rest?: string }
  | { kind: "view"; view: ViewId; /** The record it is about, as the reader named it. */ about?: string }
  | { kind: "go"; href: string; label: string }
  /** Plainly asked for, and not something this can do. Said, rather than sent to the AI to fail at. */
  | { kind: "cannot"; why: string; /** What helps instead. */ href?: string; see?: string };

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
  [/^agenda(?: items?)?\b/i, "/prepare"],
  [/^(?:board member|person|people)\b/i, "/people"],
];

const SEE = "(?:(?:show|list|see|view|open)(?: me)? )?(?:(?:all|the|my|our|open|overdue|outstanding|recent|latest|last) )*";
const VIEWS: [ViewId, RegExp][] = [
  // Questions the record answers by itself: no model is needed to list who opposed what.
  ["decided", /^what (?:has|did) (?:the|our|my) board (?:decided?|approved?)(?:,? and who (?:approved|decided|supported) (?:it|them|what))?$/i],
  ["opposed", /^who (?:has )?(?:opposed|objected to|voted against|disagreed with) (?:a|any|the|our|which|what)? ?decisions?(?:,? and (?:what was their reason|why))?$/i],
  ["reversed", /^(?:which|what) (?:earlier |past |old )?decisions (?:were|have been|got) (?:later )?(?:reversed|replaced|changed|overturned)(?:,? and why)?$/i],
  ["needs", /^(?:what(?:'s| is)? (?:needs (?:me|doing|my attention)|waiting(?: for me)?)|what (?:do i (?:need|have) to|should i|must i) do(?: next| today| now| first| before (?:the|our|my) (?:next )?(?:board )?meeting)?|my to-?do list)$/i],
  ["late", /^(?:(?:show|list|see)(?: me)? )?(?:(?:all|the|my|our|what|who|is|everything) |what's |who's )*(?:overdue|late)(?: (?:commitments|actions|action items|tasks|work|items))?$/i],
  ["commitments", new RegExp(`^(?:${SEE}(?:commitments|actions|action items|tasks)|(?:what(?:'s| is) |what are we |(?:show|list|see)(?: me)? (?:what(?:'s| is) )?(?:everything )?)(?:overdue|late|outstanding|still open)|who (?:owes|is late|has overdue)(?: what)?)$`, "i")],
  ["decisions", new RegExp(`^${SEE}decisions$`, "i")],
  ["facts", /^(?:(?:show|list|see|review|approve|check)(?: me)? )?(?:(?:all|the|new|waiting) )*facts(?: to approve| waiting)?$/i],
  ["meeting", /^(?:(?:when|what)(?:'s| is) |show(?: me)? )?(?:the |our |my )?next (?:board )?meeting$/i],
  ["help", /^(?:help|what can you do|what is (?:this|meridian)(?: app| for)?|what does (?:this|meridian)(?: app)? do|how does (?:this|meridian) work)$/i],
];

export function readCommand(text: string): Command | null {
  const said = text
    .trim()
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[?.!]+$/, "")
    .replace(/^(?:please|can you|could you|i want to|i need to|let's) /i, "");

  const made = /^(?:add|create|record|log|make|new|draft|write|schedule|plan|book|set up|upload|paste) (?:(?:a|an|the|my|our|new|some|next) )*(.+)$/i.exec(said);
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
  // "Add Priya to the board", "Invite Ana": both are done on the page with the people.
  // A name has a capital: "Add pricing to the board" is not about a person.
  if (/^(?:[Aa]dd|[Pp]ut|[Bb]ring) \p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)? (?:to|on|onto) (?:the|our|my) board$/u.test(said) || (/^invite \S/i.test(said) && !text.includes("?"))) return go("/people");
  if (/^(?:approve|finali[sz]e|finish|sign) (?:the |our |my )?(?:.* )?minutes$/i.test(said)) return go("/minutes");

  if (/^(?:prepare|get (?:me |us )?ready|prep|help me (?:prepare|get ready))(?: me| us)? (?:for )?(?:(?!.*\b(?:packs?|minutes|agenda|deck|notes)\b).*\b(?:meeting|board|q[1-4])\b.*|(?:(?:the|our|my|a) )?(?:next )?(?:board )?meeting)$/i.test(said)) return go("/prepare");
  if (/^(?:what|how) (?:should|do|must|can|shall) (?:i|we) .*\b(?:ready|prepare|prep)\b/i.test(said)) return go("/prepare");
  // "Close Board Meeting 14", "start the Q1 board": done on the meeting's own page, where what it lacks is listed first.
  const run = /^(?:close|end|finish|complete|start|begin|cancel|postpone|reschedule|move|edit|rename) (?:the |our |my )?(.*\b(?:meeting|board)\b.*)$/i.exec(said);
  if (run && !/\b(?:packs?|minutes|members?|agenda|notes)\b/i.test(run[1])) return { kind: "view", view: "run", about: run[1] };
  if (/\b(?:to|on|onto) (?:the |our |my )?agenda$/i.test(said)) return go("/prepare");
  if (/^(?:change|choose|pick|switch|set)(?: to)? (?:(?:the|my|app|another) )*(?:colou?rs?|theme|look|mascot|memo|elephant)$|^(?:dark|light) (?:mode|theme)$/i.test(said)) return go("/settings");
  const finished = /^(?:mark|close|complete|finish|update) (?:off )?(.*?)(?: (?:as )?(?:done|complete|completed|finished))?$/i.exec(said);
  if (finished && /\b(?:commitment|action|task|done|complete|completed|finished)$/i.test(said)) return { kind: "view", view: "commitments", about: finished[1].replace(/^(?:the|my|our) /i, "") };
  // "Remind Priya about the forecast": the list has the reminder, ready to copy.
  if (/^(?:remind|chase|nudge) /i.test(said)) return { kind: "view", view: "late" };
  if (/^(?:e-?mail|send|share|forward)\b.*\bpack\b/i.test(said)) return { kind: "cannot", why: "Meridian cannot send a pack yet. Publish it, and everyone whose role allows it can read it here.", href: "/packs", see: "Open board packs" };
  if (/^(?:e-?mail|send|forward|message|text|call|notify|ping|slack) /i.test(said)) {
    return { kind: "cannot", why: "Meridian cannot send messages yet. “Show overdue commitments” gives you a reminder to copy and send yourself." };
  }
  if (/^(?:delete|remove|erase) /i.test(said)) return { kind: "cannot", why: "Nothing on the record is deleted. Open it and correct or replace it, and the earlier version is kept." };

  if (/^(?:who(?:'s| is| are)? (?:is |are )?(?:on|in) (?:the|my|our) board|(?:show|list)(?: me)? (?:the |my |our )?board members)$/i.test(said)) return go("/people");

  // Before "what came of it", which is about a decision.
  const cameOut = /^what (?:came out of|came of|happened (?:in|at|during)|did (?:we|the board|our board) do (?:in|at)|was (?:said|discussed|agreed) (?:in|at|during)) (.*\b(?:meeting|board)\b.*)$/i.exec(said);
  if (cameOut) return { kind: "view", view: "met", about: cameOut[1] };

  const outcome = /^what (?:came of|followed(?: from)?|happened (?:after|with|to)) (.+)$/i.exec(said);
  if (outcome) return { kind: "view", view: "outcome", about: outcome[1] };

  const met = /^what (?:did (?:we|the board|our board) (?:decide|agree|approve)(?: on)?|was decided|happened) (?:in|at|during) ((?:.*\bmeeting\b.*|.*\bboard\b.*))$/i.exec(said);
  if (met) return { kind: "view", view: "met", about: met[1] };

  // "What do I owe the board, and by when?", "my commitments": their own work, from the record and not from a document.
  if (/^what (?:do|did|have|am) i (?:still |already )?(?:owe|owed|promised?|commit(?:ted)? to|on the hook for)(?! .*\b(?:about|in|at) )\b/i.test(said) || /^(?:(?:show|list|see|what are)(?: me)? )?my (?:own |open |overdue |late )*(?:commitments|promises|tasks|actions|action items)$/i.test(said)) return { kind: "view", view: "owes", about: ME };

  // "Is Priya behind on anything?", "Priya's commitments": what one person owes.
  const theirs = /^(?:is|has) (.+?) (?:(?:behind|late|overdue|slipping|on track|fallen behind)(?: (?:on|with) .+)?)$/i.exec(said) ?? /^(?:(?:show|list|see)(?: me)? )?(.+?)'s (?:open |overdue |late )?(?:commitments|promises|tasks|actions|action items|to-?dos?)$/i.exec(said) ?? /^what(?:'s| is) on (.+?)'s (?:plate|list)$/i.exec(said);
  if (theirs && !NOBODY.test(theirs[1])) return { kind: "view", view: "owes", about: justTheName(theirs[1]) };

  // "Is anything overdue?", "Which promises are late?": asked in any words, it is the list of what is late.
  if (/^(?:is|are|do|does|has|have|any|anything|which|what|who|whose|show|list|tell me|give me)\b/i.test(said) && (/\b(?:overdue|past due|behind schedule)\b/i.test(said) || /\b(?:promises?|commitments?|tasks?|actions?|action items?|anything|anyone|anybody|things)\b.*\blate\b/i.test(said))) return { kind: "view", view: "late" };
  const owes = /^what (?:does|did|has|is) (.+?) (?:owe|owes|promised?|commit(?:ted)? to|working on|have to do|need to do|on the hook for)(?: (?:us|me|the board))?$/i.exec(said);
  if (owes && !/^(?:we|i|they|the board|our board)$/i.test(owes[1])) return { kind: "view", view: "owes", about: justTheName(owes[1]) };

  const view = VIEWS.find(([, phrase]) => phrase.test(said))?.[0];
  if (view) return { kind: "view", view };

  // "Priya will send the plan by Friday", "record that Priya promised to send it": a promise, with its day or its word.
  const promise = /^(?:(?:[Rr]ecord|[Nn]ote|[Ll]og|[Rr]emember) (?:that )?)?([A-Z][\p{L}'-]+(?: [A-Z][\p{L}'-]+)?) (?:(?:has )?(?:promised|agreed|offered|committed) to|will) (?!not\b|never\b)(\p{L}.*)$/u.exec(said);
  if (promise && !NOT_A_NAME.test(promise[1]) && (!/ will /.test(said) || /^(?:record|note|log|remember) /i.test(said) || /\b(?:by|before|on|this|next|tomorrow|today|in \d)\b/i.test(promise[2]))) {
    return { kind: "form", form: "commitment", title: `For ${promise[1]} to ${promise[2]}` };
  }
  // "Ana to call Northwind next week" is work for somebody. The form opens, and a person checks it.
  if (!/\?\s*$/.test(text) && /^[A-Z][\p{L}'-]+(?: [A-Z][\p{L}'-]+)? (?:to|should|must|needs to|has to) (?!not\b|never\b)\p{L}/u.test(said) && !NOT_A_NAME.test(said)) {
    return { kind: "form", form: "commitment", title: `For ${said.replace(/ (?:should|must|needs to|has to) /, " to ")}` };
  }

  // Told to do something this cannot do. It says so: a quote that shares a word with the order is no reply to it.
  if (!/\?\s*$/.test(text) && /^(?:settle|decide|approve|reject|replace|withdraw) /i.test(said)) return { kind: "view", view: "decisions" };
  if (!/\?\s*$/.test(text) && /^(?:close|end|start|begin|cancel|move|rename|edit|correct|change|update|set|assign|invite|sign|vote|publish|export|print|download|copy|import|translate|undo|archive|merge|join|buy|pay|order) \S/i.test(said)) {
    return { kind: "cannot", why: "I cannot do that from here. Open the record itself to change it, or ask me “What can you do?”" };
  }

  const place = /^(?:open|go to|take me to|show(?: me)?) (?:(?:the|my|our) )?(.+?)(?: page)?$/i.exec(said)?.[1].toLowerCase();
  const page = place && PAGES.find((p) => p.label.toLowerCase() === place || p.href === `/${place}` || p.href === OTHER_NAMES[place]);
  return page ? go(page.href) : null;
}

/** What stands where a person's name would, and is not one. */
const NOBODY = /^(?:any|every|some|no|what|who)|^(?:it|this|that|they|we|i)$|\b(?:the|our|my|board|commitments?|work|tasks?|promises?|things?)\b/i;

/** "What does Priya still owe us?" asks about Priya, and nobody is called "Priya still". */
const justTheName = (who: string) => who.replace(/\s+(?:still|now|currently|actually|also|already|really|even)\b/gi, "").trim();

/** What starts a sentence with a capital and is nobody. */
const NOT_A_NAME = /^(?:What|Who|When|Why|Where|Which|How|We|I|It|This|That|There|They|The|Our|My|Move|Need|Want|Add|Invite|Time|(?:Any|Some|Every|No)(?:thing|body|one)?)\b/;

/** Whoever asks. No name can be this. */
export const ME = "\u0000me";

const OTHER_NAMES: Record<string, string> = {
  home: "/dashboard", "institutional memory": "/memory", "prepare meeting": "/prepare", "meeting notes": "/notes", packs: "/packs", facts: "/facts",
};

const go = (href: string): Command => ({ kind: "go", href, label: PAGES.find((p) => p.href === href)?.label ?? href });

// Words in every question about a board, which would match every record.
const COMMON = new Set("the and for are was did has had who how why any all our you not but can may get got its his her him she one two out off too via per let say see yet own what when where which that this with from have does were they them their there about board meeting decision decided decide approved who's into been than then your ours said says think thinks thought words quote quotes opinion last next year month week still much many about should would could tell show know happened".split(" "));

/** "Pricing" and "price" are one word here, as are "rejected" and "reject". */
const stem = (word: string) => word.replace(/(?:ing|ed|es|e|s)$/, "");
/** From the start of a word, so that "late" is not found in "Platform". What is left of a short word must be all of it. */
const holds = (text: string, word: string) => {
  const root = stem(word);
  return new RegExp(`(?<![\\p{L}\\p{N}])${root.length < 4 ? `${word}(?![\\p{L}\\p{N}])` : root}`, "u").test(text);
};

/** "Who was against it?" and "Why?" are about what was asked before them. */
export const leansOnLast = (text: string) => /\b(?:it|he|she|they|him|them)\b|\b(?:that|this|those)[?.!\s]*$|^(?:and |but )?(?:why|who|how|when)(?: not)?[?.!\s]*$/i.test(text.trim());

/** What a question is about, once the words of every question are gone. */
export const topicOf = (question: string) => [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !COMMON.has(w));

/** The records that share the most words with a question, best first. For when there is no AI to ask. */
export function matching<T extends { words: string; title?: string }>(question: string, records: T[], most = 5, /** Words they must share. One is often a coincidence. */ least = 1): T[] {
  const said = question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const asked = topicOf(said);
  const scored = records.map((r) => {
    const words = r.words.toLowerCase();
    const title = (r.title ?? "").toLowerCase();
    // Two words of the question side by side in the title, "model b" say, mean this very record.
    const pairs = said.split(" ").filter((w, i, all) => i > 0 && !COMMON.has(w) && !COMMON.has(all[i - 1]) && title.includes(`${all[i - 1]} ${w}`)).length;
    return { r, hits: asked.filter((w) => holds(words, w)).length + asked.filter((w) => holds(title, w)).length + 2 * pairs };
  });
  const best = Math.max(0, ...scored.map(({ hits }) => hits));
  return scored
    // One word in common is a coincidence beside a record that has them all.
    .filter(({ hits }) => hits >= least && hits * 2 >= best)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, most)
    .map(({ r }) => r);
}
