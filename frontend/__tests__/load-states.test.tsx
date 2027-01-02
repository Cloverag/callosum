import { ApiError } from "../src/lib/http";
import { serverMessage } from "../src/lib/error-text";
import type { ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { SESSION, serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import CalendarPage from "../src/app/calendar/page";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";
import DecisionsPage from "../src/app/decisions/page";
import DocumentsPage from "../src/app/documents/page";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import PeoplePage from "../src/app/people/page";
import FactsPage from "../src/app/facts/page";
import MeetingsPage from "../src/app/meetings/page";
import MinutesPage from "../src/app/minutes/page";
import NotesPage from "../src/app/notes/page";
import PacksPage from "../src/app/packs/page";
import PreparePage from "../src/app/prepare/page";
import ResolutionsPage from "../src/app/resolutions/page";

/** Loading, failed, empty and write-failed are four different facts, and none may look like another. */

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: jest.fn() }) }));

const EMPTY = /no .* yet|no facts are|no .* match|no upcoming|nothing was left out|no duplicate names|all clear|no material|no meetings/i;

/** Page, the request it cannot do without, and what it says when that answers with nothing. */
const LISTS: [string, ComponentType, string, string | null][] = [
  ["commitments", CommitmentsPage, "/api/commitments", "No commitments yet."],
  ["decisions", DecisionsPage, "/api/decisions", "No decisions yet."],
  ["documents", DocumentsPage, "/api/documents", "No documents yet"],
  ["duplicate names", EntityConflictsPage, "/api/conflicts", "No new duplicate names to settle"],
  ["people", PeoplePage, "/api/board-members", "No board members yet"],
  ["facts", FactsPage, "/api/facts", "No facts are waiting yet."],
  ["meetings", MeetingsPage, "/api/meetings", "No upcoming meetings."],
  ["minutes", MinutesPage, "/api/minutes", "No minutes yet."],
  ["meeting notes", NotesPage, "/api/notes", "No meeting notes yet."],
  ["packs", PacksPage, "/api/packs", "No board packs yet."],
  ["resolutions", ResolutionsPage, "/api/resolutions", "No resolutions yet."],
  // An empty calendar is a grid of days that each say "no meetings", not a sentence.
  ["calendar", CalendarPage, "/api/meetings", null],
];

describe.each(LISTS)("%s", (_name, Page, source, nothing) => {
  it("says it is loading, and claims nothing", async () => {
    serve({ hang: [source] });
    render(<Page />);
    expect(screen.getAllByRole("status")[0]).toHaveTextContent(/^Loading/);
    expect(document.body.textContent).not.toMatch(EMPTY);
  });

  it("says it failed, stops loading, and does not look empty", async () => {
    serve({ fail: [source] });
    render(<Page />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be loaded.*The server said no/);
    expect(document.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(EMPTY);
    expect(screen.queryAllByRole("group", { name: /no meetings/ })).toHaveLength(0);
  });

  it("says it is empty, and does not blame a filter nobody set", async () => {
    serve({ empty: true });
    render(<Page />);
    if (nothing === null) expect(await screen.findAllByRole("group", { name: /no meetings/ })).toHaveLength(42);
    else expect(await screen.findByText(nothing)).toBeInTheDocument();
    expect(screen.queryByText(/match these filters/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

it("draft, approved, withheld and failed each look like themselves", async () => {
  const card = (id: string) => within(document.getElementById(id)!);
  serve();
  const packs = render(<PacksPage />);
  await screen.findByText("Draft pack");
  expect(card("p1").getByText("Draft")).toBeInTheDocument();
  expect(card("p2").getByText("Published")).toBeInTheDocument();
  expect(card("p2").getByText("1 withheld")).toBeInTheDocument();
  expect(card("p1").queryByText(/withheld/)).not.toBeInTheDocument();
  packs.unmount();

  const decisions = render(<DecisionsPage />);
  await screen.findByText("Hire a CFO");
  expect(card("x1").getByText("Proposed")).toBeInTheDocument();
  expect(card("x2").getByText("Passed")).toBeInTheDocument();
  decisions.unmount();

  serve({ fail: ["/api/packs"] });
  render(<PacksPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Board packs could not be loaded.");
  expect(screen.queryByText(/withheld/)).not.toBeInTheDocument();
});

it("prepare: a failed load is said", async () => {
  serve({ fail: ["/api/agenda"] });
  render(<PreparePage />);
  expect(await screen.findByText("Meeting preparation could not be loaded.")).toBeInTheDocument();
});

it("meetings: one with no date is listed, not dropped", async () => {
  serve();
  render(<MeetingsPage />);
  expect(await screen.findByText("Undated draft")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /Not scheduled, 1/ })).toBeInTheDocument();
});

describe("a second request that fails is not passed off as an answer", () => {
  it("documents: a failed list of what was left out does not claim everything was checked", async () => {
    serve({ fail: ["/api/documents/quarantine"] });
    render(<DocumentsPage />);
    expect(await screen.findByText("CFO memo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Left out" }));
    expect(await screen.findByText("What was left out could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was left out")).not.toBeInTheDocument();
  });

  it("calendar: a failed agenda does not say the meeting has none", async () => {
    serve({ fail: ["/api/agenda"] });
    render(<CalendarPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: /Q3 board/ }))[0]);
    expect(await screen.findByText(/The agenda could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText("No agenda items yet.")).not.toBeInTheDocument();
  });

  it.each([
    ["commitments", CommitmentsPage, "Send the forecast", /Owner names could not be loaded/, "Owner name not loaded"],
    ["resolutions", ResolutionsPage, "Resolved to adopt", /Director names could not be loaded/, "Director name not loaded"],
  ])("%s: a failed directory does not say the person is hidden from you", async (_n, Page, loaded, said, name) => {
    serve({ fail: ["/api/board-members"] });
    render(<Page />);
    expect(await screen.findByText(loaded)).toBeInTheDocument();
    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(screen.getAllByText(name)).not.toHaveLength(0);
    expect(screen.queryByText(/not in the visible directory/)).not.toBeInTheDocument();
  });

  it("packs: failed material does not say none was assigned", async () => {
    serve({ fail: ["/api/meetings/m1/material"] });
    render(<PacksPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit pack" }))[0]);
    expect(await screen.findByText(/material could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No material has been assigned/)).not.toBeInTheDocument();
  });
});

describe("dashboard", () => {
  it.each([
    ["/api/meetings", "Meetings could not be loaded.", ["Your board, meeting by meeting"], "Needs you"],
    ["/api/conflicts", "Duplicate names could not be loaded.", ["All clear"], "Needs you"],
    ["/api/decisions", "Decisions could not be loaded.", ["No decisions yet.", "No decision recorded"], "Q3 board"],
    ["/api/graph", "Memory could not be loaded.", ["In the board’s own words"], "Needs you"],
  ])("%s failing names it and leaves out only the cards that need it", async (path, said, gone, kept) => {
    serve({ fail: [path] });
    render(<DashboardPage />);
    expect(await screen.findByText(said)).toBeInTheDocument();
    for (const text of gone) expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(screen.getByText(kept)).toBeInTheDocument();
  });

  it("counts the facts waiting, so it does not say all clear over them", async () => {
    const queue = { facts: [], total: 40, withheld: 0 };
    const server = serve({ empty: true });
    const ordinary = server.getMockImplementation()!;
    server.mockImplementation(async (input, init) =>
      String(input) === "/api/facts" ? ({ ok: true, status: 200, json: async () => queue } as Response) : ordinary(input, init));
    render(<DashboardPage />);
    expect(await screen.findByRole("link", { name: /Approve facts 40/ })).toHaveAttribute("href", "/facts");
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
    expect(screen.queryByText("Answer access requests")).not.toBeInTheDocument(); // not this reader's to answer
  });

  it("counts access requests for a founder", async () => {
    serve();
    render(<SessionGate><DashboardPage /></SessionGate>);
    expect(await screen.findByRole("link", { name: /Answer access requests 1/ })).toHaveAttribute("href", "/people");
  });

  it("gives a new company its first steps, and not All clear", async () => {
    serve({ empty: true });
    render(<DashboardPage />);
    for (const [name, href] of [[/^Add a document.*Last quarter/, "/documents"], [/^Add your board/, "/people"], [/^Plan your next meeting/, "/calendar"]] as const)
      expect(await screen.findByRole("link", { name })).toHaveAttribute("href", href);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your board’s record starts here");
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
  });

  it("keeps the steps that are left once something else is waiting", async () => {
    const server = serve({ empty: true });
    const ordinary = server.getMockImplementation()!;
    const ahead = new Date(Date.now() + 5 * 86_400_000).toISOString();
    server.mockImplementation(async (url, init) => String(url) === "/api/meetings"
      ? ({ ok: true, status: 200, statusText: "", json: async () => [{ id: "m9", title: "First board", status: "scheduled", scheduled_start: ahead, scheduled_end: ahead, created_at: ahead }] }) as Response : ordinary(url, init));
    render(<DashboardPage />);
    expect(await screen.findByRole("link", { name: /^Prepare meetings.*1$/ })).toBeInTheDocument();
    for (const name of [/^Add a document.*Last quarter/, /^Add your board/]) expect(await screen.findByRole("link", { name })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Plan your next meeting/ })).not.toBeInTheDocument();
  });

  it("says all clear to a reader when nothing is waiting", async () => {
    const server = serve({ empty: true });
    const ordinary = server.getMockImplementation()!;
    server.mockImplementation(async (url, init) => String(url) === "/auth/context"
      ? ({ ok: true, status: 200, statusText: "", json: async () => ({ ...SESSION, role: "observer", can_edit: false }) }) as Response : ordinary(url, init));
    render(<SessionGate><DashboardPage /></SessionGate>);
    expect(await screen.findByText("All clear")).toBeInTheDocument();
  });

  it("does not ask for a board or a meeting that it could not read", async () => {
    serve({ empty: true, fail: ["/api/board-members"] });
    render(<DashboardPage />);
    expect(await screen.findByRole("link", { name: /^Plan your next meeting/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Add your board/ })).not.toBeInTheDocument();
  });

  it.each([["/api/decisions", "Record outcomes"], ["/api/facts", "Approve facts"], ["/api/conflicts", "Settle duplicate names"], ["/api/meetings", "Prepare meetings"]])("does not say all clear while %s is unknown", async (path, row) => {
    serve({ empty: true, fail: [path] });
    render(<DashboardPage />);
    expect(await screen.findByText(row, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
  });

  it("says there are no decisions rather than drawing an empty card", async () => {
    serve({ empty: true });
    render(<DashboardPage />);
    expect(await screen.findByText("No decisions yet.")).toBeInTheDocument();
  });
});

describe("a write that fails says so, and keeps what was there", () => {
  it.each([/^Same: merge them/, /^Different: keep both/])("duplicate names: %s", async (action) => {
    serve({ fail: ["POST /api/conflicts/e1/approve", "POST /api/conflicts/e1/reject"] });
    render(<EntityConflictsPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: action }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("That was not recorded");
    expect(screen.getByText("Raj Patel")).toBeInTheDocument();
  });

  it("documents: filing one", async () => {
    serve({ fail: ["POST /api/documents/intake"] });
    render(<DocumentsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a document" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Memo" } });
    fireEvent.change(dialog.getByLabelText("Source text"), { target: { value: "Text" } });
    fireEvent.change(dialog.getByLabelText(/Who may read it/), { target: { value: "1" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add document" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(dialog.getByLabelText("Title")).toHaveValue("Memo");
  });

  it("packs: creating one", async () => {
    serve({ fail: ["POST /api/packs"] });
    render(<PacksPage />);
    await screen.findByText("Draft pack");
    fireEvent.click(screen.getByRole("button", { name: "New pack" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Meeting"), { target: { value: "m2" } }); // the one without a pack
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Pack" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create pack" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("The server said no.");
  });
});

describe("saving a meeting", () => {
  const saved = { id: "m1", title: "Renamed", status: "scheduled", scheduled_start: null, scheduled_end: null, location: null, version: 2 };

  async function edit() {
    render(<CalendarPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: /Q3 board/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: "Renamed" } });
    return title.closest("form")!;
  }
  const versions = (server: jest.Mock) =>
    server.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(String(init.body)).expected_version);

  it("creating one: the refusal is shown and the form keeps what was typed", async () => {
    serve({ fail: ["POST /api/meetings"] });
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole("button", { name: "New meeting" }));
    const title = await screen.findByLabelText("Title");
    fireEvent.change(title, { target: { value: "Offsite" } });
    fireEvent.submit(title.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(title).toHaveValue("Offsite");
  });

  /** Answers the PATCH as stale, with or without a readable current copy. */
  function stale(theirs: unknown) {
    const server = serve();
    const ordinary = server.getMockImplementation()!;
    server.mockImplementation(async (input, init) => {
      const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
      if (init?.method === "PATCH") return answer(409, { error: { code: "stale_resource", detail: "expected version 1, current 5" } });
      if (String(input) === "/api/meetings/m1") return theirs ? answer(200, theirs) : answer(500, { error: { code: "internal", detail: "no" } });
      return ordinary(input, init);
    });
    return server;
  }

  it("says the meeting changed even when the newer copy cannot be read", async () => {
    stale(null);
    fireEvent.submit(await edit());
    expect(await screen.findByRole("alert")).toHaveTextContent("This meeting changed while you were editing it");
  });

  it("after loading their version, saves against it instead of being refused again", async () => {
    const server = stale({ ...saved, title: "Theirs", version: 5 });
    const form = await edit();
    fireEvent.submit(form);
    fireEvent.click(await screen.findByRole("button", { name: "Load their version" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Merged" } });
    fireEvent.submit(form);
    await waitFor(() => expect(versions(server)).toEqual([1, 5]));
  });
});

it("says a server fault in plain words, and keeps the words the server meant for the reader", () => {
  expect(serverMessage(new ApiError(500, "internal", "An internal error occurred."))).toBe("Something went wrong on our side. Try again in a minute.");
  expect(serverMessage(new ApiError(422, "invalid", "path.meeting_id: Input should be a valid UUID"))).toBe("The link may be wrong, or the record was removed.");
  expect(serverMessage(new ApiError(503, "answers_unavailable", "Answers are not available right now."))).toBe("Answers are not available right now.");
});
