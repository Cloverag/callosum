import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";

import { EVERYTHING, serve, stubBrowser } from "../test-support/server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import { TooltipProvider } from "../src/components/vendor/tooltip";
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
import PrivacyPage from "../src/app/privacy/page";
import ResolutionsPage from "../src/app/resolutions/page";
import SettingsPage from "../src/app/settings/page";

/**
 * axe over every page, inside the real shell, and over every dialog.
 *
 * It finds missing names, broken roles and a skipped heading level. It cannot see: jsdom
 * has no layout, so contrast is `palette-contrast.test.ts`'s job, and target size, reflow
 * and what a screen reader actually says are nobody's here.
 */

let mockPathname = "/dashboard";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn() }),
  useParams: () => ({ id: "m1" }),
}));

// The graph canvas is an ES module jest cannot load, so the canvas and its evidence panel are
// not checked here; the rest of /memory is, including the list that restates the graph.
jest.mock("../src/app/memory/knowledge-graph", () => ({ KnowledgeGraph: () => null, EvidencePanel: () => null }));

beforeEach(() => {
  stubBrowser();
  window.localStorage.clear();
});

async function violations(node: Element | Document = document): Promise<string[]> {
  const { violations: found } = await axe.run(node, {
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    rules: { "color-contrast": { enabled: false } },
  });
  return found
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`));
}

beforeAll(() => {
  let n = 0;
  Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => `t${n++}` }, configurable: true });
});

async function open(Page: ComponentType, path: string) {
  mockPathname = path;
  document.title = "Meridian Board OS";
  document.documentElement.lang = "en";
  render(
    <TooltipProvider>
      <SessionGate>
        <AppShell>
          <Page />
        </AppShell>
      </SessionGate>
    </TooltipProvider>,
  );
  await screen.findByRole("button", { name: "Sign out" });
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
  ["/memory", MemoryPage, /View the graph as a list/],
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

  it("the demo page", async () => {
    serve();
    await open(DemoPage, "/demo");
    expect(await violations()).toEqual([]);
  });

  it("the page shown when the shell itself fails", async () => {
    // It replaces the whole document, so it is parsed as one. axe needs a live tree to run on.
    const html = renderToStaticMarkup(<GlobalError error={new Error("x")} reset={() => {}} />);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(parsed.documentElement.lang).toBe("en");
    document.body.replaceChildren(...parsed.body.childNodes);
    document.title = "Meridian Board OS";
    expect(await violations(document.body)).toEqual([]);
    document.body.replaceChildren();
  });
});

describe("every dialog", () => {
  const click = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole("button", { name }))[0]);

  const DIALOGS: [string, string, ComponentType, () => Promise<unknown>][] = [
    ["mobile navigation", "/settings", SettingsPage, () => click("Open navigation")],
    ["meeting detail", "/calendar", CalendarPage, () => click(/Q3 board/)],
    ["new meeting", "/calendar", CalendarPage, () => click("New meeting")],
    ["edit meeting", "/calendar", CalendarPage, async () => { await click(/Q3 board/); await click("Edit"); }],
    ["add a document", "/documents", DocumentsPage, () => click("Add a document")],
    ["revise", "/documents", DocumentsPage, () => click("Revise")],
    ["add notes", "/notes", NotesPage, () => click("Add notes")],
    ["start meeting", "/meetings/m1", MeetingViewPage, () => click("Start meeting")],
    ["add decision", "/decisions", DecisionsPage, () => click("Add decision")],
    ["correct decision", "/decisions", DecisionsPage, () => click("Correct")],
    ["add commitment", "/commitments", CommitmentsPage, () => click("Add commitment")],
    ["correct commitment", "/commitments", CommitmentsPage, () => click("Correct")],
    ["draft resolution", "/resolutions", ResolutionsPage, () => click("Draft resolution")],
    ["record vote", "/resolutions", ResolutionsPage, () => click("Record vote")],
    ["add board member", "/people", PeoplePage, () => click("Add board member")],
    ["remove access", "/people", PeoplePage, () => click("Remove Sam Roy's access")],
    ["new pack", "/packs", PacksPage, async () => { await screen.findByText("Draft pack"); await click("New pack"); }],
    ["new pack version", "/packs", PacksPage, () => click("New version")],
    ["pack builder", "/packs", PacksPage, async () => { await click("Edit pack"); await screen.findByText("Before you publish"); }],
    ["publish confirmation", "/packs", PacksPage, async () => { await click("Edit pack"); await click("Publish…"); }],
  ];

  it.each(DIALOGS)("%s", async (_name, path, Page, show) => {
    serve();
    await open(Page, path);
    await show();
    expect(await screen.findByRole("dialog")).toHaveAccessibleName();
    expect(await violations()).toEqual([]);
  });

  it.each(["documents history", "left out", "meeting material", "week", "day"])("and the %s panel", async (panel) => {
    serve();
    const [Page, path] = panel === "meeting material" ? [MeetingsPage, "/meetings"] : /week|day/.test(panel) ? [CalendarPage, "/calendar"] : [DocumentsPage, "/documents"];
    await open(Page as ComponentType, path as string);
    if (panel === "left out") fireEvent.click(await screen.findByRole("tab", { name: /Left out/ }));
    else await click(panel === "documents history" ? "History" : panel === "meeting material" ? "Material" : panel);
    await act(async () => {});
    expect(await violations()).toEqual([]);
  });
});

it.each(["nothing yet", "what needs me", "show commitments", "show decisions", "approve facts", "next meeting", "help", "who opposed it?"])("the assistant, saying: %s", async (said) => {
  serve({ fail: ["POST /api/ask"] });
  await open(SettingsPage, "/settings");
  fireEvent.click(await screen.findByRole("button", { name: "Ask Meridian" }));
  if (said !== "nothing yet") {
    fireEvent.change(await screen.findByLabelText("Ask Meridian anything"), { target: { value: said } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.queryByText(/Reading your record|Searching your board/)).toBeNull());
  }
  expect(await violations()).toEqual([]);
});

it("a record's history", async () => {
  serve();
  await open(DecisionsPage, "/decisions");
  fireEvent.click((await screen.findAllByRole("button", { name: "History" }))[1]);
  expect(await screen.findByText(/No corrections on record|changed from/)).toBeInTheDocument();
  expect(await violations()).toEqual([]);
});

it("the review form for each kind of suggestion", async () => {
  serve();
  await open(NotesPage, "/notes");
  for (const review of await screen.findAllByRole("button", { name: "Review" })) fireEvent.click(review);
  expect(screen.getAllByRole("group", { name: /^Review:/ })).toHaveLength(3);
  expect(await violations()).toEqual([]);
});

describe("the check itself", () => {
  it("fails on a button with no name, a field with no label and a skipped heading", async () => {
    render(<main><h1>Page</h1><h3>Skipped</h3><button type="button" /><input /></main>);
    const rules = (await violations()).map((fault) => fault.split(":")[0]);
    expect(rules).toEqual(expect.arrayContaining(["button-name", "label", "heading-order"]));
  });
});
