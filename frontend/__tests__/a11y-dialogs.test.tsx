import type { ComponentType } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

import { serve } from "../test-support/server";
import { browser, inShell, violations } from "../test-support/a11y";
import CalendarPage from "../src/app/calendar/page";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import DocumentsPage from "../src/app/documents/page";
import MeetingViewPage from "../src/app/meetings/[id]/page";
import NotesPage from "../src/app/notes/page";
import PeoplePage from "../src/app/people/page";
import PacksPage from "../src/app/packs/page";
import ResolutionsPage from "../src/app/resolutions/page";
import SettingsPage from "../src/app/settings/page";

/** axe over every dialog and panel. The pages are in `a11y.test.tsx`. */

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

describe("every dialog", () => {
  const click = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole("button", { name }))[0]);

  const DIALOGS: [string, string, ComponentType, () => Promise<unknown>][] = [
    ["mobile navigation", "/settings", SettingsPage, () => click("Open navigation")],
    ["meeting detail", "/calendar", CalendarPage, () => click(/Q3 board/)],
    ["new meeting", "/calendar", CalendarPage, () => click("New meeting")],
    ["edit meeting", "/calendar", CalendarPage, async () => { await click(/Q3 board/); await click("Edit"); }],
    ["add a document", "/documents", DocumentsPage, () => click("Add a document")],
    ["revise", "/documents", DocumentsPage, () => click(/^New version: /)],
    ["add notes", "/notes", NotesPage, () => click("Add notes")],
    ["start meeting", "/meetings/m1", MeetingViewPage, () => click("Start meeting")],
    ["add decision", "/decisions", DecisionsPage, () => click("Add decision")],
    ["correct decision", "/decisions", DecisionsPage, () => click(/^Correct: /)],
    ["add commitment", "/commitments", CommitmentsPage, () => click("Add commitment")],
    ["correct commitment", "/commitments", CommitmentsPage, () => click(/^Correct: /)],
    ["draft resolution", "/resolutions", ResolutionsPage, () => click("Draft resolution")],
    ["record vote", "/resolutions", ResolutionsPage, () => click(/^Record vote: /)],
    ["add board member", "/people", PeoplePage, () => click("Add member")],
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

  it.each(["documents history", "left out", "week", "day"])("and the %s panel", async (panel) => {
    serve();
    const [Page, path] = /week|day/.test(panel) ? [CalendarPage, "/calendar"] : [DocumentsPage, "/documents"];
    await open(Page as ComponentType, path as string);
    if (panel === "left out") fireEvent.click(await screen.findByRole("tab", { name: /Left out/ }));
    else await click(panel === "documents history" ? /^History/ : panel);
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
    await waitFor(() => expect(screen.queryByText(/Working out what to look for/)).toBeNull());
  }
  expect(await violations()).toEqual([]);
});

it("a record's history", async () => {
  serve();
  await open(DecisionsPage, "/decisions");
  fireEvent.click((await screen.findAllByRole("button", { name: /^History/ }))[1]);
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
