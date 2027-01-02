import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * A timestamp as a short calendar date in the viewer's own time zone.
 *
 * One copy for every card (#249). The five it replaces pinned `timeZone: "UTC"` to
 * dodge a hydration mismatch, but these cards only render client-side behind
 * `SessionGate`, and UTC showed an evening event in the Americas on the next day while
 * the calendar, which uses local days, showed the right one.
 */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDay(day: string): string {
  // A bare YYYY-MM-DD parsed as a Date is UTC midnight, which renders as the previous
  // day west of Greenwich. Splitting the parts avoids the shift entirely — the same
  // class of bug `dayKey` in lib/calendar.ts exists to prevent.
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A document named only by its file, `board_pack_q3.pdf`, reads as "Board pack q3". A title somebody wrote is left alone. */
export function readableTitle(title: string): string {
  if (/\s/.test(title) || !/_|\.(txt|md|vtt|pdf|docx)$/i.test(title)) return title;
  const words = title
    .replace(/\.(txt|md|vtt|pdf|docx)$/i, "")
    .split("_")
    // FY27 and Q3 are capitals; a word shouted in a file name is not.
    .map((w) => (/^(?:fy|q|h)\d+$/i.test(w) ? w.toUpperCase() : /^[A-Z]{5,}$/.test(w) ? w.toLowerCase() : w))
    .join(" ")
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : title;
}

/** What a list offers to choose from. Two of one name also say what tells them apart. */
export function toldApart<T extends { id: string }>(items: T[], name: (item: T) => string, more: (item: T) => string): { id: string; label: string }[] {
  const times = new Map<string, number>();
  for (const item of items) times.set(name(item), (times.get(name(item)) ?? 0) + 1);
  return items.map((item) => ({ id: item.id, label: times.get(name(item))! > 1 ? `${name(item)} (${more(item)})` : name(item) }));
}
