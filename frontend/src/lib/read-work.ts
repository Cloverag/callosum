import { dayKey } from "@/lib/calendar";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";

/** "friday", "jan 5", "5 january 2027", "2027-01-05", "in 3 days", as a day. Null when it is none of them, or no such day. */
function dayOf(said: string, today: Date): string | null {
  const text = said.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, "$1").replace(/,/g, "");
  const plus = (days: number) => dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days));
  if (text === "today") return plus(0);
  if (text === "tomorrow") return plus(1);
  const later = /^in (\d{1,3}) (day|week)s?$/.exec(text);
  if (later) return plus(Number(later[1]) * (later[2] === "week" ? 7 : 1));
  // "Friday" on a Friday is the one to come.
  const weekday = DAYS.indexOf(text.replace(/^(?:this|next) /, ""));
  if (weekday >= 0) return plus((weekday - today.getDay() + 7) % 7 || 7);

  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  const monthFirst = new RegExp(`^${MONTH} (\\d{1,2})(?: (\\d{4}))?$`).exec(text);
  const dayFirst = new RegExp(`^(\\d{1,2}) ${MONTH}(?: (\\d{4}))?$`).exec(text);
  const [y, m, d] = iso
    ? [Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])]
    : monthFirst
      ? [Number(monthFirst[3] ?? NaN), MONTHS.indexOf(monthFirst[1]), Number(monthFirst[2])]
      : dayFirst
        ? [Number(dayFirst[3] ?? NaN), MONTHS.indexOf(dayFirst[2]), Number(dayFirst[1])]
        : [NaN, -1, NaN];
  if (m < 0) return null;
  const at = (year: number) => new Date(year, m, d);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = Number.isNaN(y) ? (at(today.getFullYear()) < start ? at(today.getFullYear() + 1) : at(today.getFullYear())) : at(y);
  return day.getMonth() === m && day.getDate() === d ? dayKey(day) : null; // "Feb 30" is no day
}

const WHEN = `(?:today|tomorrow|in \\d{1,3} (?:day|week)s?|(?:(?:this|next) )?(?:${DAYS.join("|")})|\\d{4}-\\d\\d-\\d\\d|${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?: \\d{4})?)`;

export type When = { date?: string; start?: string };

/** The day and the hour in "schedule a board meeting on January 15 at 3pm". What is not plainly said is left out. */
export function readWhen(said: string, today = new Date()): When {
  const day = new RegExp(`\\b${WHEN}\\b`, "i").exec(said);
  const at = /\bat (\d{1,2})(?::(\d\d))?\s*(am|pm)?\b/i.exec(said);
  let start: string | undefined;
  if (at) {
    const said12 = Number(at[1]);
    const hour = at[3] ? (said12 % 12) + (at[3].toLowerCase() === "pm" ? 12 : 0) : said12;
    // "At 3" is morning or afternoon, and only the reader knows. "At 15:00" is not in doubt.
    const plain = at[3] ? said12 >= 1 && said12 <= 12 : at[2] !== undefined || hour > 12;
    if (plain && hour < 24 && Number(at[2] ?? 0) < 60) start = `${String(hour).padStart(2, "0")}:${at[2] ?? "00"}`;
  }
  return { date: (day && dayOf(day[0], today)) ?? undefined, start };
}

/**
 * "For Priya to send the revised forecast by Friday" is an owner, a task and a day. Each part goes
 * to its own field of the form, where a person checks it. A name two members share is left for them.
 */
export function readWork<M extends { id: string; full_name: string }>(said: string, members: M[], today = new Date()): { title: string; owner_board_member_id?: string; due_date?: string; /** Named as the owner, and nobody on the board. */ stranger?: string } {
  let text = said.trim();
  let due_date: string | undefined;
  const due = new RegExp(`[\\s,]*\\b(?:by|due(?: on| by)?|before|on)?\\s*\\b(${WHEN})[.\\s]*$`, "i").exec(text);
  const day = due && dayOf(due[1], today);
  if (day) {
    due_date = day;
    text = text.slice(0, due.index);
  }

  let owner_board_member_id: string | undefined;
  const named = (name: string) => {
    const asked = name.toLowerCase();
    const found = members.filter((m) => m.full_name.toLowerCase() === asked || m.full_name.toLowerCase().split(/\s+/).includes(asked));
    return found.length === 1 ? found[0] : undefined;
  };
  // "for Priya to…", "for Priya Nair: …", "Priya to…", "Priya will…", or "… for Marcus" at the end.
  const first = /^(?:for )?([\p{L}'’.-]+(?: [\p{L}'’.-]+)??)(?:\s*[:,]\s*|\s+(?:to|will|should|must)\s+)(?=\S)/iu.exec(text);
  const last = /\s+(?:for|owned by|assigned to)\s+([\p{L}'’.-]+(?: [\p{L}'’.-]+)?)$/iu.exec(text);
  const [cut, who] = first && named(first[1]) ? [text.slice(first[0].length), named(first[1])] : last && named(last[1]) ? [text.slice(0, last.index), named(last[1])] : [text, undefined];
  // "For Priya" alone names nobody's task, so the words stay.
  if (who && cut.trim()) {
    owner_board_member_id = who.id;
    text = cut;
  }
  let stranger: string | undefined;
  if (first && !who && /^for /i.test(text) && /^\p{Lu}/u.test(first[1]) && !members.some((m) => m.full_name.toLowerCase().split(/\s+/).includes(first[1].toLowerCase()))) {
    stranger = first[1];
    text = text.slice(first[0].length);
  }
  text = text.trim();
  return { title: text.charAt(0).toUpperCase() + text.slice(1), owner_board_member_id, due_date, ...(stranger && { stranger }) };
}
