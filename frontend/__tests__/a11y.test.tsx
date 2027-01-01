import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, render, screen, within } from "@testing-library/react";

import { EVERYTHING, serve } from "../test-support/server";
import { browser, inShell, violations } from "../test-support/a11y";
import CalendarPage from "../src/app/calendar/page";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";
import DecisionsPage from "../src/app/decisions/page";
import DemoPage from "../src/app/demo/page";
import DocumentsPage from "../src/app/documents/page";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import FactsPage from "../src/app/facts/page";
import RouteError from "../src/app/error";
import GlobalError from "../src/app/global-error";
import Loading from "../src/app/loading";
import MeetingViewPage from "../src/app/meetings/[id]/page";
import MeetingsPage from "../src/app/meetings/page";
import MemoryPage from "../src/app/memory/page";
import MinutesPage from "../src/app/minutes/page";
import NotesPage from "../src/app/notes/page";
import NotFound from "../src/app/not-found";
import PeoplePage from "../src/app/people/page";
import PacksPage from "../src/app/packs/page";
import PreparePage from "../src/app/prepare/page";
import JoinPage from "../src/app/join/page";
import PrivacyPage from "../src/app/privacy/page";
import ResolutionsPage from "../src/app/resolutions/page";
import SettingsPage from "../src/app/settings/page";

/** axe over every page, inside the real shell. The dialogs are in `a11y-dialogs.test.tsx`. */

let mockPathname = "/dashboard";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn() }),
  useParams: () => ({ id: "m1" }),
}));

// The graph canvas is an ES module jest cannot load, so the canvas and its evidence panel are
// not checked here; the rest of /memory is, including the list that restates the graph.
jest.mock("../src/app/memory/knowledge-graph", () => ({ KnowledgeGraph: () => null, EvidencePanel: () => null }));

browser();

async function open(Page: ComponentType, path: string) {
  mockPathname = path;
  await inShell(Page);
}

const PAGES: [string, ComponentType, RegExp][] = [
  ["/calendar", CalendarPage, /Q3 board/],
  ["/commitments", CommitmentsPage, /Send the forecast/],
  ["/dashboard", DashboardPage, /Q3 board/],
  ["/decisions", DecisionsPage, /Adopt the plan/],
  ["/documents", DocumentsPage, /CFO memo/],
  ["/entity-conflicts", EntityConflictsPage, /Raj Patel/],
  ["/facts", FactsPage, /Pat takes Plan B/],
  ["/meetings", MeetingsPage, /Q3 board/],
  ["/meetings/m1", MeetingViewPage, /Runway/],
  ["/memory", MemoryPage, /The words behind it|was made in|approved/],
  ["/minutes", MinutesPage, /The board met/],
  ["/notes", NotesPage, /Launch in March/],
  ["/packs", PacksPage, /Draft pack/],
  ["/people", PeoplePage, /Sam Roy/],
  ["/prepare", PreparePage, /Runway/],
  ["/privacy", PrivacyPage, /What this demo stores/],
  ["/resolutions", ResolutionsPage, /Resolved to adopt/],
  ["/settings", SettingsPage, /What you may see/],
];

describe("every page", () => {
  it.each(PAGES)("%s", async (path, Page, loaded) => {
    serve();
    await open(Page, path);
    expect(await within(screen.getByRole("main")).findAllByText(loaded, {}, { timeout: 3000 })).not.toHaveLength(0);
    expect(await violations()).toEqual([]);
  });

  const LISTS = PAGES.filter(([path]) => !["/privacy", "/settings"].includes(path));

  it.each(LISTS)("%s when nothing loads", async (path, Page) => {
    serve({ fail: EVERYTHING });
    await open(Page, path);
    expect(await within(screen.getByRole("main")).findAllByRole("alert")).not.toHaveLength(0);
    expect(await violations()).toEqual([]);
  });

  it.each(LISTS)("%s when there is nothing", async (path, Page) => {
    serve({ empty: true });
    await open(Page, path);
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    expect(await violations()).toEqual([]);
  });

  it.each([
    ["error", () => <RouteError error={new Error("x")} reset={() => {}} />],
    ["loading", Loading],
    ["not found", NotFound],
  ] as [string, ComponentType][])("the %s page", async (_name, Page) => {
    jest.spyOn(console, "error").mockImplementation(() => {}); // the error page logs what it was given
    serve();
    await open(Page, "/dashboard");
    expect(await violations()).toEqual([]);
  });

  it("the page an invitation opens, before and after it is read", async () => {
    window.history.replaceState(null, "", "/join#secret");
    serve({ writes: { "POST /auth/invitation": { company: "Aster Ltd", invited_by: "Pat Lee", name: "Ada Park", email_hint: "a…@example.com", role: "director", expires_at: "2027-01-08T10:00:00Z" } } });
    render(<JoinPage />); // it has no menu round it
    await screen.findByRole("heading", { name: "Join Aster Ltd" });
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(await violations()).toEqual([]);
    window.history.replaceState(null, "", "/");
  });

  it("the demo page", async () => {
    serve();
    await open(DemoPage, "/demo");
    expect(await violations()).toEqual([]);
  });

  it("the page shown when the shell itself fails", async () => {
    // It replaces the whole document, so it is parsed as one. axe needs a live tree to run on.
    const html = renderToStaticMarkup(<GlobalError error={new Error("x")} />);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(parsed.documentElement.lang).toBe("en");
    document.body.replaceChildren(...parsed.body.childNodes);
    document.title = "Meridian Board OS";
    expect(await violations(document.body)).toEqual([]);
    document.body.replaceChildren();
  });
});

describe("the check itself", () => {
  it("fails on a button with no name, a field with no label and a skipped heading", async () => {
    render(<main><h1>Page</h1><h3>Skipped</h3><button type="button" /><input /></main>);
    const rules = (await violations()).map((fault) => fault.split(":")[0]);
    expect(rules).toEqual(expect.arrayContaining(["button-name", "label", "heading-order"]));
  });
});
