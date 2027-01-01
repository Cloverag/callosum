import type { ComponentType } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { onePage, serve, stubBrowser } from "../test-support/server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";
import DecisionsPage from "../src/app/decisions/page";
import DocumentsPage from "../src/app/documents/page";
import FactsPage from "../src/app/facts/page";
import MinutesPage from "../src/app/minutes/page";
import PacksPage from "../src/app/packs/page";
import PeoplePage from "../src/app/people/page";
import ResolutionsPage from "../src/app/resolutions/page";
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
    const asked = `${init?.method ?? "GET"} ${String(input).split("?")[0]}`;
    const key = asked.replace(/\/page$/, "");
    if (!(key in answers)) return ordinary(input, init);
    const [status, records] = answers[key] as [number, unknown];
    const body = key === asked ? records : onePage(records as [], String(input));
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
  fireEvent.click(card(id).getByRole("button", { name: (n) => n === name || n.startsWith(`${name}: `) }));
  const dialog = within(await screen.findByRole("dialog"));
  const type = (field: string, value: string) => fireEvent.change(dialog.getByLabelText(field), { target: { value } });
  const save = () => dialog.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ });
  return { dialog, type, save };
}

it("records the outcome of a proposed decision, choosing nothing for the reader", async () => {
  const server = start({ "POST /api/decisions/x1/transition": [200, {}] });
  const { dialog, type, save } = await form(DecisionsPage, "Adopt the plan", "x1", "Record outcome");
  expect(save()).toBeDisabled();
  expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose…", "Passed", "Not passed", "Deferred"]);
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

it("does not call minutes or a pack replaced while the new version is only a draft", async () => {
  const at = "2026-07-01T09:00:00Z";
  const minutes = { meeting_id: "m1", body: "We met.", version: 1, finalised_at: at, created_at: at };
  const pack = { meeting_id: "m1", title: "Pack", version: 1, published_at: at, created_at: at, items: [], withheld_items: 0 };
  const show = async (Page: ComponentType, path: string, record: object, settled: string, next: string) => {
    start({ [`GET ${path}`]: [200, [
      { ...record, id: "old", version_no: 1, status: settled, superseded_by_id: "new" },
      { ...record, id: "new", version_no: 2, status: next, superseded_by_id: null },
    ]] });
    render(<Page />);
    await waitFor(() => expect(document.getElementById("old")).not.toBeNull());
    const said = [card("old").getByRole("link", { name: /version 2$/ }).textContent, card("old").getByRole("heading", { level: 2 }).className.includes("text-muted")];
    cleanup();
    return said;
  };
  expect(await show(MinutesPage, "/api/minutes", minutes, "final", "draft")).toEqual(["Correction drafted: version 2", false]);
  expect(await show(MinutesPage, "/api/minutes", minutes, "final", "final")).toEqual(["Corrected by version 2", true]);
  expect(await show(PacksPage, "/api/packs", pack, "published", "draft")).toEqual(["New version drafted: version 2", false]);
  expect(await show(PacksPage, "/api/packs", pack, "published", "published")).toEqual(["Replaced by version 2", true]);
});

it("takes a deferred decision up again as a new one, and adds no work to a rejected one", async () => {
  const decision = { meeting_id: "m1", rationale: "Too early.", version: 1, sensitivity: 0, withheld_stances: 0, stances: [], created_at: "2026-07-01T09:00:00Z", superseded_by_id: null };
  const server = start({
    "GET /api/decisions": [200, [
      { ...decision, id: "d", title: "Open in Berlin", status: "deferred" },
      { ...decision, id: "r", title: "Sell the van", status: "rejected" },
    ]],
    "POST /api/decisions/d/supersede": [201, {}],
  });
  const { type, save } = await form(DecisionsPage, "Open in Berlin", "d", "Take up again");
  type("Meeting", "m1");
  fireEvent.click(save()); // the old words are the starting point
  await screen.findByText("Decision taken up again.");
  expect(posts(server)).toEqual([
    ["/api/decisions/d/supersede", { expected_version: 1, meeting_id: "m1", new_title: "Open in Berlin", rationale: "Too early." }],
  ]);
  cleanup();
  render(<CommitmentsPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Add commitment" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Add commitment" }));
  const options = within(await screen.findByLabelText("Decision it belongs to")).getAllByRole("option");
  expect(options.map((o) => o.textContent)).toEqual(["Choose…", "Open in Berlin"]);
});

describe("minutes", () => {
  const meeting = { id: "m1", title: "Q3 board", status: "in_progress", version: 1, scheduled_start: null, scheduled_end: null, location: null };
  const minutes = { id: "n1", meeting_id: "m1", body: "The board met.", status: "draft", version: 4, version_no: 1, superseded_by_id: null, finalised_at: null, created_at: "2026-07-01T09:00:00Z" };
  const page = (m: object[], more: Answers = {}) => start({ "GET /api/meetings": [200, [meeting]], "GET /api/minutes": [200, m], ...more });

  it("are written, then finalised only after a warning", async () => {
    const server = page([]);
    render(<MinutesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Write minutes" }));
    fireEvent.change(await screen.findByLabelText("Meeting"), { target: { value: "m1" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "We met." } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Draft saved.");
    expect(posts(server)).toEqual([["/api/minutes", { meeting_id: "m1", body: "We met." }]]);
    cleanup();

    const next = page([minutes]);
    render(<MinutesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Finalise" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/only be corrected by a new version/)).toBeInTheDocument();
    expect(posts(next)).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Finalise" }));
    await screen.findByText("Minutes finalised.");
    expect(posts(next)).toEqual([["/api/minutes/n1/finalise", { expected_version: 4 }]]);
    expect(screen.queryByRole("button", { name: "Write minutes" })).toBeNull(); // this meeting has its minutes
  });

  it("are corrected by a new version once final", async () => {
    const server = page([{ ...minutes, status: "final", finalised_at: "2026-07-02T09:00:00Z" }]);
    render(<MinutesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^Correct/ }));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.change(await screen.findByLabelText("Minutes"), { target: { value: "The board met twice." } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Corrected version drafted.");
    expect(posts(server)).toEqual([["/api/minutes/n1/supersede", { new_body: "The board met twice.", expected_version: 4 }]]);
  });
});

describe("resolutions", () => {
  const resolution = { id: "r1", decision_id: "x1", title: "Resolved to adopt", body: "The plan is adopted.", status: "draft", signing_state: "not_applicable", version: 3, version_no: 1, superseded_by_id: null, adopted_at: null, votes: [], created_at: "2026-07-01T09:00:00Z" };
  const names = () => screen.queryAllByRole("button", { name: /vote|outcome|Edit|Amend|action|Draft resolution/ }).map((b) => b.textContent);

  it("take votes, and a person records the outcome", async () => {
    const server = start({ "POST /api/resolutions/r1/vote": [200, {}], "POST /api/resolutions/r1/transition": [200, {}] });
    const { type, save } = await form(ResolutionsPage, "Resolved to adopt", "r1", "Record vote");
    expect(screen.getByLabelText("Board member")).toHaveValue("b1"); // the only one there is
    type("Vote", "against");
    fireEvent.click(save());
    await screen.findByText("Vote recorded.");
    fireEvent.click(card("r1").getByRole("button", { name: /^Record outcome: / }));
    fireEvent.change(await screen.findByLabelText("What did the board decide?"), { target: { value: "adopted" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Outcome recorded.");
    expect(posts(server)).toEqual([
      ["/api/resolutions/r1/vote", { board_member_id: "b1", vote: "against" }],
      ["/api/resolutions/r1/transition", { new_status: "adopted", expected_version: 1 }],
    ]);
  });

  it("are drafted for a decision that stands", async () => {
    const server = start({ "POST /api/resolutions": [201, {}] });
    render(<ResolutionsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Draft resolution" }));
    fireEvent.change(await screen.findByLabelText("Decision it carries out"), { target: { value: "x2" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hire" } });
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "We hire." } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Resolution drafted.");
    expect(posts(server)).toEqual([["/api/resolutions", { decision_id: "x2", title: "Hire", body: "We hire." }]]);
  });

  it("cannot be adopted, or become work, once the board turned the decision down", async () => {
    const decision = { id: "x1", meeting_id: "m1", title: "Adopt the plan", rationale: null, status: "rejected", version: 2, sensitivity: 0, withheld_stances: 0, stances: [], created_at: "2026-07-01T09:00:00Z", superseded_by_id: null };
    start({
      "GET /api/decisions": [200, [decision]],
      "GET /api/resolutions": [200, [resolution, { ...resolution, id: "r2", title: "Adopted earlier", status: "adopted" }]],
    });
    const { dialog } = await form(ResolutionsPage, "Adopted earlier", "r1", "Record outcome");
    expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose…", "Rejected"]);
    expect(card("r2").queryAllByRole("button", { hidden: true })).toEqual([]);
  });

  it("lets the next step follow at once, on the version the last one made", async () => {
    const server = start({ "POST /api/resolutions/r1/transition": [200, {}] });
    const ordinary = server.getMockImplementation()!;
    let version = 3;
    server.mockImplementation(async (input, init) => {
      if (String(input).endsWith("/vote")) version += 1;
      if (String(input) !== "/api/resolutions") return ordinary(input, init);
      const body = [{ ...resolution, version }];
      if (version > 3) await new Promise((done) => setTimeout(done, 50)); // a real refresh takes a moment
      return { ok: true, status: 200, statusText: "", json: async () => body } as Response;
    });
    const { type, save } = await form(ResolutionsPage, "Resolved to adopt", "r1", "Record vote");
    type("Vote", "for");
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByLabelText("Vote")).toBeNull());
    fireEvent.click(card("r1").getByRole("button", { name: /^Record outcome: / }));
    fireEvent.change(await screen.findByLabelText("What did the board decide?"), { target: { value: "adopted" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Outcome recorded.");
    expect(posts(server).at(-1)).toEqual(["/api/resolutions/r1/transition", { new_status: "adopted", expected_version: 4 }]);
  });

  it("become one action once adopted", async () => {
    const server = start({ "GET /api/resolutions": [200, [{ ...resolution, status: "adopted" }]], "POST /api/resolutions/r1/bridge-commitment": [201, {}] });
    const { type, save } = await form(ResolutionsPage, "Resolved to adopt", "r1", "Make it an action");
    type("Owner", "b1");
    fireEvent.click(save());
    await screen.findByText("Added to Commitments.");
    expect(posts(server)).toEqual([["/api/resolutions/r1/bridge-commitment", { owner_board_member_id: "b1", due_date: null }]]);
  });

  it("let a director vote for their own seat and nothing else", async () => {
    const seat = { id: "b1", full_name: "Pat Lee", role: "director", voting: "voting", active: true, organization: null, contact_email: null, version: 1 };
    const as = async (principal_id: string | null) => {
      start({
        "GET /auth/context": [200, { principal_id: "p", name: "Pat Lee", role: "director", clearance: 3, workspace_id: "w", can_edit: false }],
        "GET /api/board-members": [200, [{ ...seat, principal_id }, { ...seat, id: "b2", full_name: "Sam Roy", principal_id: "p2" }]],
      });
      render(<SessionGate><ResolutionsPage /></SessionGate>);
      await screen.findByText("Resolved to adopt");
    };
    await as("p");
    await waitFor(() => expect(names()).toEqual(["Record vote"]));
    fireEvent.click(screen.getByRole("button", { name: /^Record vote/ }));
    expect(within(await screen.findByLabelText("Board member")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose…", "Pat Lee"]);
    cleanup();
    await as(null);
    await screen.findByText("Pat Lee", { selector: "li span" }); // the directory has loaded
    expect(names()).toEqual([]);
  });
});

describe("people", () => {
  const inSession = (role: string, answers: Answers = {}) => {
    const server = start({
      "GET /auth/context": [200, { principal_id: "p", name: "Pat Lee", role, clearance: 3, workspace_id: "w-1", can_edit: true }],
      ...answers,
    });
    render(<SessionGate><PeoplePage /></SessionGate>);
    return server;
  };

  it("links a board seat to a login, sending only what moved", async () => {
    const server = inSession("founder");
    await screen.findByText("Sam Roy");
    fireEvent.click(screen.getByRole("button", { name: "Edit Pat Lee" }));
    fireEvent.change(await screen.findByLabelText("Their login (optional)"), { target: { value: "p" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Board member saved.");
    const [url, init] = server.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect([url, JSON.parse(init.body)]).toEqual(["/api/board-members/b1", { expected_version: 1, principal_id: "p" }]);
  });

  it("gives, approves and removes access", async () => {
    const server = inSession("founder");
    await screen.findByText("Sam Roy asked for them to be Investor");
    fireEvent.click(screen.getByRole("button", { name: "Approve: Account p7" }));
    await screen.findByText("Access given.");
    fireEvent.click(screen.getByRole("button", { name: "Remove Sam Roy's access" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove access" }));
    await screen.findByText("Access removed.");
    fireEvent.click(screen.getByRole("button", { name: "Give access" }));
    fireEvent.change(await screen.findByLabelText("Account ID"), { target: { value: "p8" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "observer" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }));
    await screen.findByText("Access given.");
    expect(posts(server)).toEqual([
      ["/api/membership/requests/q9/approve", undefined],
      ["/api/membership/p2/revoke", undefined],
      ["/api/membership", { principal_id: "p8", role: "observer" }],
    ]);
  });

  it("reads the list again after a refusal, so the next try can work", async () => {
    const member = { id: "b1", full_name: "Pat Lee", role: "director", voting: "voting", active: true, organization: null, contact_email: null, principal_id: null };
    let version = 1;
    const server = inSession("exec");
    const ordinary = server.getMockImplementation()!;
    server.mockImplementation(async (input: string, init?: RequestInit) => {
      const answer = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: "", json: async () => body }) as Response;
      if (init?.method === "POST") {
        const stale = JSON.parse(String(init.body)).expected_version !== 2;
        version = 2; // somebody else changed it first
        return stale ? answer(409, { error: { code: "stale_resource", detail: "Changed by somebody else." } }) : answer(200, {});
      }
      return String(input).startsWith("/api/board-members") ? answer(200, [{ ...member, version }]) : ordinary(input, init);
    });
    const leave = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Mark as left: Pat Lee" }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Mark as left" }));
    };
    await leave();
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await leave();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posts(server).map(([, body]) => body.expected_version)).toEqual([1, 2]);
  });

  it("shows an executive the board, and does not ask who can sign in", async () => {
    const server = inSession("exec");
    expect(await screen.findByText("Pat Lee", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("Who can sign in")).toBeNull();
    expect(server.mock.calls.some(([url]) => String(url).startsWith("/api/membership"))).toBe(false);
  });
});

it("creates a workspace once, even when opening it fails the first time", async () => {
  const server = start({
    "GET /auth/context": [409, { error: { code: "workspace_not_selected", detail: "Choose a workspace." } }],
    "GET /auth/me": [200, { principal_id: "acc-1" }],
    "POST /workspaces": [201, { workspace_id: "w-new" }],
    "POST /auth/workspace": [500, { error: { code: "internal", detail: "x" } }],
  });
  render(<SessionGate><p>in</p></SessionGate>);
  expect(await screen.findByText("acc-1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create a new workspace" }));
  fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Harbor Ltd" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Workspace ID")).toHaveValue("w-new");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(posts(server)).toHaveLength(3));
  expect(posts(server).map(([url]) => url)).toEqual(["/workspaces", "/auth/workspace", "/auth/workspace"]);
});

it("signs in where the browser keeps nothing", async () => {
  const kept = Object.getOwnPropertyDescriptor(window, "localStorage")!;
  Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("denied", "SecurityError"); } });
  try {
    const server = start({
      "GET /auth/context": [409, { error: { code: "workspace_not_selected", detail: "Choose a workspace." } }],
      "GET /auth/me": [200, { principal_id: "acc-1" }],
      "POST /auth/workspace": [200, {}],
    });
    render(<SessionGate><p>in</p></SessionGate>);
    fireEvent.change(await screen.findByLabelText("Workspace ID"), { target: { value: "w-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(posts(server).map(([url]) => url)).toEqual(["/auth/workspace"]));
    await waitFor(() => expect(server.mock.calls.filter(([url]) => url === "/auth/context").length).toBeGreaterThan(1)); // it went on
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    Object.defineProperty(window, "localStorage", kept);
  }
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
  expect(screen.getAllByText("This name is not in the document")).toHaveLength(1); // only the invented one
  expect(screen.getByText("Pat takes Plan B.")).toBeInTheDocument();
  expect(screen.getByText(/1 above your clearance/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Approve: Pat Lee" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, approve: Pat Lee" }));
  // It keeps its place: were the list to close up, a second click would approve the next one unread.
  expect(await screen.findByText("Approved")).toBeInTheDocument();
  expect(screen.getByText("role: CFO")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve: Pat Lee" })).toBeNull();
  // Turned down for good, so it asks first.
  fireEvent.click(screen.getByRole("button", { name: "Reject: Pat Lee assigned to Plan B" }));
  expect(posts(server)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Yes, reject: Pat Lee assigned to Plan B" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That was not recorded. Somebody already decided this one.");
  expect(screen.getByText("Pat takes Plan B.")).toBeInTheDocument();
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
    const status = screen.getByLabelText("Status");
    expect(within(status).getAllByRole("option").map((o) => o.textContent)).toEqual(["Draft", "Scheduled"]);
    fireEvent.change(status, { target: { value: "scheduled" } });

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
  expect(await screen.findByRole("heading", { level: 1, name: /^Real one is (today|tomorrow)$/ })).toBeInTheDocument();
});

it("the assistant can be opened from the header, where its column does not fit", async () => {
  stubBrowser();
  start();
  render(<SessionGate><AppShell><SettingsPage /></AppShell></SessionGate>);
  fireEvent.click(await screen.findByRole("button", { name: "Ask Meridian" }));
  expect(await screen.findByRole("dialog", { name: "Ask Meridian" })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "j", ctrlKey: true });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
