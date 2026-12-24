import type { ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve, stubBrowser } from "../test-support/server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";
import DecisionsPage from "../src/app/decisions/page";
import DocumentsPage from "../src/app/documents/page";
import FactsPage from "../src/app/facts/page";
import SettingsPage from "../src/app/settings/page";
import { meetingsApi, type Meeting } from "../src/lib/meetings";

/** Work the app can open must also be closable in it. */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions", useRouter: () => ({ push: jest.fn() }) }));

type Answers = Record<string, unknown>;

/** The shared server, with some requests answered differently. */
function start(answers: Answers = {}) {
  const server = serve();
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const key = `${init?.method ?? "GET"} ${String(input).split("?")[0]}`;
    if (!(key in answers)) return ordinary(input, init);
    const [status, body] = answers[key] as [number, unknown];
    return { ok: status < 400, status, statusText: "", json: async () => body } as Response;
  });
  return server as unknown as jest.Mock;
}
const posts = (server: jest.Mock) =>
  server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [String(url), init.body && JSON.parse(init.body)]);
const card = (id: string) => within(document.getElementById(id)!);

async function form(Page: ComponentType, title: string, id: string, name: string) {
  render(<Page />);
  await screen.findByText(title);
  fireEvent.click(card(id).getByRole("button", { name }));
  const dialog = within(await screen.findByRole("dialog"));
  const type = (field: string, value: string) => fireEvent.change(dialog.getByLabelText(field), { target: { value } });
  const save = () => dialog.getByRole("button", { name: "Save" });
  return { dialog, type, save };
}

it("records the outcome of a proposed decision, choosing nothing for the reader", async () => {
  const server = start({ "POST /api/decisions/x1/transition": [200, {}] });
  const { dialog, type, save } = await form(DecisionsPage, "Adopt the plan", "x1", "Record outcome");
  expect(save()).toBeDisabled();
  expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose…", "Approved", "Rejected", "Deferred"]);
  type("What did the board decide?", "approved");
  fireEvent.click(save());
  await screen.findByText("Outcome recorded.");
  expect(posts(server)).toEqual([["/api/decisions/x1/transition", { new_status: "approved", expected_version: 1 }]]);
});

it("replaces an approved decision at an open meeting", async () => {
  const server = start({ "POST /api/decisions/x2/supersede": [201, {}] });
  const { type, save } = await form(DecisionsPage, "Hire a CFO", "x2", "Replace");
  type("Meeting", "m1");
  type("New decision", "Hire a part-time CFO");
  fireEvent.click(save());
  await screen.findByText("Replacement proposed.");
  expect(posts(server)).toEqual([
    ["/api/decisions/x2/supersede", { expected_version: 1, meeting_id: "m1", new_title: "Hire a part-time CFO", rationale: null }],
  ]);
});

it("does not call a decision replaced while its replacement is only proposed", async () => {
  const decision = { meeting_id: "m1", rationale: null, version: 1, sensitivity: 0, withheld_stances: 0, stances: [], created_at: "2026-07-01T09:00:00Z" };
  start({ "GET /api/decisions": [200, [
    { ...decision, id: "old", title: "Old plan", status: "approved", superseded_by_id: "new" },
    { ...decision, id: "new", title: "New plan", status: "proposed", superseded_by_id: null },
  ]] });
  render(<DecisionsPage />);
  await screen.findByText("Old plan");
  expect(card("old").getByRole("link")).toHaveTextContent("Replacement proposed: “New plan”");
  expect(card("old").queryByRole("button", { name: "Replace" })).toBeNull();
});

it("records an update on a commitment, with or without a new status", async () => {
  const server = start({ "POST /api/commitments/c1/updates": [200, {}] });
  const { dialog, type, save } = await form(CommitmentsPage, "Send the forecast", "c1", "Record update");
  expect(save()).toBeDisabled(); // a move always has its reason
  expect(dialog.queryByRole("option", { name: "Completed" })).toBeNull(); // not from open
  type("What happened", "Half of it is written");
  type("New status (optional)", "in_progress");
  fireEvent.click(save());
  await screen.findByText("Update recorded.");
  expect(posts(server)).toEqual([
    ["/api/commitments/c1/updates", { expected_version: 1, note: "Half of it is written", new_status: "in_progress" }],
  ]);
});

it("approves and rejects facts one at a time, and shows all of each", async () => {
  const server = start({
    "POST /api/facts/f1/approve": [204, null],
    "POST /api/facts/f2/reject": [409, { error: { code: "conflict", detail: "Somebody already decided this one." } }],
  });
  render(<FactsPage />);
  expect(await screen.findByText("role: CFO")).toBeInTheDocument();
  expect(screen.getByText("“Pat takes Plan B.”")).toBeInTheDocument();
  expect(screen.getByText(/1 above your clearance/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Approve: Pat Lee" }));
  await waitFor(() => expect(screen.queryByText("role: CFO")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Reject: Pat Lee assigned to Plan B" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That was not recorded. Somebody already decided this one.");
  expect(screen.getByText("“Pat takes Plan B.”")).toBeInTheDocument();
  expect(posts(server).map(([url]) => url)).toEqual(["/api/facts/f1/approve", "/api/facts/f2/reject"]);
});

it("offers to read a document again when the AI could not", async () => {
  const doc = { id: "d1", title: "Board deck", doc_type: "memo", source_uri: null, sensitivity: 1, authored_at: null, ingested_at: "2026-07-01T09:00:00Z", revision: 1, superseded_by_id: null, extraction: "failed" };
  const server = start({ "GET /api/documents": [200, [doc]], "POST /api/documents/d1/retry": [204, null] });
  render(<DocumentsPage />);
  expect(await screen.findByText("Not fully read by AI")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Read again" }));
  expect(await screen.findByText("Being read by AI")).toBeInTheDocument();
  expect(posts(server).map(([url]) => url)).toEqual(["/api/documents/d1/retry"]);
});

describe("a new meeting", () => {
  const made = { id: "m9", title: "Q4", status: "draft", version: 1, scheduled_start: null, scheduled_end: null, location: null } as unknown as Meeting;
  afterEach(() => jest.restoreAllMocks());

  it("is scheduled when the reader says so, and is made only once if that fails", async () => {
    stubBrowser();
    const create = jest.spyOn(meetingsApi, "create").mockResolvedValue(made);
    const update = jest.spyOn(meetingsApi, "update").mockResolvedValue({ ...made, version: 2 });
    const transition = jest.spyOn(meetingsApi, "transition").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(made);
    const onClose = jest.fn();
    render(<MeetingForm open editing={null} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Q4" } });
    fireEvent.click(screen.getByLabelText("Status"));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Draft", "Scheduled"]);
    // A mouse in a browser highlights an option before it clicks; jsdom has to be told.
    fireEvent.mouseMove(options[1]);
    await waitFor(() => expect(options[1]).toHaveAttribute("data-highlighted"));
    fireEvent.click(options[1]);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());

    const save = screen.getByRole("button", { name: "Create meeting" });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(transition).toHaveBeenLastCalledWith("m9", "scheduled", 1);
    fireEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
    expect(transition).toHaveBeenLastCalledWith("m9", "scheduled", update.mock.calls.length ? 2 : 1);
  });
});

it("the dashboard does not offer a cancelled or finished meeting as the next one", async () => {
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  const m = (id: string, title: string, status: string) => ({ id, title, status, scheduled_start: soon, scheduled_end: soon, location: null, version: 1 });
  start({ "GET /api/meetings": [200, [m("1", "Called off", "cancelled"), m("2", "Finished", "completed"), m("3", "Real one", "scheduled")]] });
  render(<DashboardPage />);
  expect(await screen.findByText("Real one")).toBeInTheDocument();
  expect(screen.queryByText("Called off")).toBeNull();
  expect(await screen.findByText(/1 meeting this week/)).toBeInTheDocument();
});

it("the assistant can be opened from the header, where its column does not fit", async () => {
  stubBrowser((query) => query === "(max-width: 1279px)");
  start();
  render(<SessionGate><AppShell><SettingsPage /></AppShell></SessionGate>);
  fireEvent.click(await screen.findByRole("button", { name: "Ask Meridian AI" }));
  expect(await screen.findByRole("dialog", { name: "Meridian AI" })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
