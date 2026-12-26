/** Every page, grouped by the life of a meeting: prepare it, record it, remember it. */
export type PageLink = { href: string; label: string };

export const PAGE_GROUPS: { label: string | null; items: PageLink[] }[] = [
  { label: null, items: [{ href: "/dashboard", label: "Today" }] },
  {
    label: "Prepare",
    items: [
      { href: "/prepare", label: "Prepare meeting" },
      { href: "/calendar", label: "Calendar" },
      { href: "/meetings", label: "Meetings" },
      { href: "/packs", label: "Board packs" },
    ],
  },
  {
    label: "Record",
    items: [
      { href: "/notes", label: "Meeting notes" },
      { href: "/minutes", label: "Minutes" },
      { href: "/decisions", label: "Decisions" },
      { href: "/resolutions", label: "Resolutions" },
      { href: "/commitments", label: "Commitments" },
    ],
  },
  {
    label: "Memory",
    items: [
      { href: "/documents", label: "Documents" },
      { href: "/memory", label: "Institutional Memory" },
      { href: "/facts", label: "Facts to approve" },
      { href: "/entity-conflicts", label: "Duplicate names" },
    ],
  },
];

export const LAST_PAGES: PageLink[] = [
  { href: "/people", label: "People" },
  { href: "/settings", label: "Settings" },
];

export const PAGES: PageLink[] = [...PAGE_GROUPS.flatMap((g) => g.items), ...LAST_PAGES];
