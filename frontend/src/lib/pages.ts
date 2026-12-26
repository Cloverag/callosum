export type PageLink = { href: string; label: string };
/** A line of the menu. Its pages are the tabs across the top of each of them. */
export type Place = { label: string; pages: PageLink[] };

/** Few enough to hold in mind. The first page of each is where the menu goes. */
export const PLACES: Place[] = [
  { label: "Today", pages: [{ href: "/dashboard", label: "Today" }] },
  {
    label: "Meetings",
    pages: [
      { href: "/meetings", label: "Meetings" },
      { href: "/calendar", label: "Calendar" },
      { href: "/prepare", label: "Prepare" },
      { href: "/packs", label: "Board packs" },
      { href: "/notes", label: "Notes" },
      { href: "/minutes", label: "Minutes" },
    ],
  },
  {
    label: "Decisions",
    pages: [
      { href: "/decisions", label: "Decisions" },
      { href: "/resolutions", label: "Resolutions" },
    ],
  },
  { label: "Commitments", pages: [{ href: "/commitments", label: "Commitments" }] },
  {
    label: "Memory",
    pages: [
      { href: "/memory", label: "Memory" },
      { href: "/documents", label: "Documents" },
      { href: "/facts", label: "Facts to approve" },
      { href: "/entity-conflicts", label: "Duplicate names" },
    ],
  },
];

export const LAST_PLACES: Place[] = [
  { label: "People", pages: [{ href: "/people", label: "People" }] },
  { label: "Settings", pages: [{ href: "/settings", label: "Settings" }] },
];

export const PAGES: PageLink[] = [...PLACES, ...LAST_PLACES].flatMap((p) => p.pages);

export const isAt = (href: string, pathname: string) => pathname === href || pathname.startsWith(`${href}/`);
export const placeOf = (pathname: string) => [...PLACES, ...LAST_PLACES].find((p) => p.pages.some((page) => isAt(page.href, pathname)));
