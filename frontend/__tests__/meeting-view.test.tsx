import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import MeetingViewPage from "../src/app/meetings/[id]/page";

/** One page to run a meeting from (FR-LIVE-01). What it cannot show, it says. */

let mockId = "m1";
jest.mock("next/navigation", () => ({
  usePathname: () => "/meetings/m1",
  useRouter: () => ({ push: jest.fn() }),
  useParams: () => ({ id: mockId }),
}));

beforeEach(() => {
  mockId = "m1";
});

const MEETING = { id: "m1", title: "Q3 board", status: "scheduled", scheduled_start: null, scheduled_end: null, location: null, version: 1 };
const item = (id: string, document_id: string, agenda_item_id: string | null) => ({ id, document_id, agenda_item_id, position: 1, note: null });
const pack = (id: string, version_no: number, more: object) => ({
  id, title: `Pack ${version_no}`, meeting_id: "m1", status: "published", version_no, version: 1, items: [], withheld_items: 0, superseded_by_id: null, ...more,
});

type Answers = Record<string, unknown>;

/** The shared server, with some reads answered differently and every request's URL kept. */
function open(answers: Answers = {}, switches: Parameters<typeof serve>[0] = {}, page = <MeetingViewPage />) {
  const server = serve(switches);
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const key = `${init?.method ?? "GET"} ${String(input).split("?")[0]}`;
    if (!(key in answers)) return ordinary(input, init);
    const [status, body] = answers[key] as [number, unknown];
    return { ok: status < 400, status, statusText: "", json: async () => body } as Response;
  });
  render(page);
  return server as jest.Mock;
}
const panel = async (name: string) => within(await screen.findByRole("region", { name }));
const moves = (server: jest.Mock) =>
  server.mock.calls.filter(([url]) => String(url).endsWith("/transition")).map(([, init]) => JSON.parse(init.body));

it("puts the agenda, the pack, open actions and this meeting's notes on one page", async () => {
  const server = open({
    "GET /api/packs": [200, [
      pack("old", 1, { superseded_by_id: "new", items: [item("i0", "d2", null)] }),
      pack("new", 2, { items: [item("i1", "d1", "a1"), item("i2", "d2", null)], withheld_items: 1 }),
    ]],
    "GET /api/meetings/m1/pack-review": [200, {
      open_commitments: [
        { id: "c1", title: "Hire a CFO", status: "open", owner_name: "Sam Roy", due_date: null, overdue: false },
        { id: "c2", title: "Send the forecast", status: "open", owner_name: null, due_date: "2026-01-01", overdue: true },
      ],
      open_commitments_withheld: 2,
    }],
  });
  const agenda = await panel("Agenda and board pack");
  expect(await agenda.findByText("Pack 2 · version 2")).toBeInTheDocument();
  expect((await agenda.findByText("Runway")).closest("li")).toHaveTextContent("Board deck");
  expect(agenda.getByText("Runway").closest("li")).not.toHaveTextContent("CFO memo");
  expect(agenda.getByText(/CFO memo/)).toBeInTheDocument();
  // One in the pack, one in the material assigned beside it.
  expect(await agenda.findAllByText("1 withheld")).toHaveLength(2);

  const actions = await panel("Every open commitment");
  expect((await actions.findAllByRole("listitem")).map((li) => li.textContent)).toEqual([
    "Send the forecastOwner not in the visible directory · Due Jan 1, 2026, overdue",
    "SRHire a CFOSam Roy · No due date",
  ]);
  expect(actions.getByText("2 withheld")).toBeInTheDocument();

  expect(await screen.findByText("Launch in March")).toBeInTheDocument();
  expect(server.mock.calls.map(([url]) => String(url))).toContain("/api/notes?meeting_id=m1");
});

it("asks for every part at once, and for none of them twice", async () => {
  let arrive!: () => void;
  const late = new Promise<void>((done) => { arrive = done; });
  const server = serve({});
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    if (String(input) === "/api/meetings/m1") await late;
    return ordinary(input, init);
  });
  render(<MeetingViewPage />);
  const asked = () => server.mock.calls.map(([url]) => String(url));
  for (const part of ["/api/agenda?meeting_id=m1", "/api/graph", "/api/notes?meeting_id=m1", "/api/meetings/m1/material"]) {
    expect(asked()).toContain(part); // the meeting itself is still on its way
  }
  arrive();
  await panel("Agenda and board pack");
  await screen.findByRole("heading", { name: "Notes" });
  expect(asked()).toEqual([...new Set(asked())]);
});

it("starts the meeting only after saying what that locks", async () => {
  const server = open({ "POST /api/meetings/m1/transition": [200, { ...MEETING, status: "in_progress", version: 2 }] });
  fireEvent.click(await screen.findByRole("button", { name: "Start meeting" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/agenda and the board pack are locked/)).toBeInTheDocument();
  expect(moves(server)).toEqual([]);
  fireEvent.click(dialog.getByRole("button", { name: "Start meeting" }));
  expect(await screen.findByText("In progress")).toBeInTheDocument();
  expect(moves(server)).toEqual([{ new_status: "in_progress", expected_version: 1 }]);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "End meeting" })).toBeInTheDocument();
});

const AHEAD = { scheduled_start: "2099-01-12T10:00:00Z", scheduled_end: "2099-01-12T11:00:00Z" };

it("schedules a draft that has its date", async () => {
  const draft = { ...MEETING, ...AHEAD, status: "draft" };
  const server = open({ "GET /api/meetings/m1": [200, draft], "POST /api/meetings/m1/transition": [200, { ...draft, status: "scheduled", version: 2 }] });
  fireEvent.click(await screen.findByRole("button", { name: "Schedule meeting" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Schedule meeting" }));
  expect(await screen.findByRole("button", { name: "Start meeting" })).toBeInTheDocument();
  expect(moves(server)).toEqual([{ new_status: "scheduled", expected_version: 1 }]);
});

it("says that the day has not come before it starts a meeting early", async () => {
  open({ "GET /api/meetings/m1": [200, { ...MEETING, ...AHEAD }] });
  fireEvent.click(await screen.findByRole("button", { name: "Start meeting" }));
  expect(within(await screen.findByRole("dialog")).getByText(/which has not come yet/)).toBeInTheDocument();
});

const STALE = [409, { error: { code: "stale_resource", detail: "expected version 1, current 2" } }];

it("never turns a refused start into an offer to end the meeting", async () => {
  // Somebody else has already started it.
  const server = open({ "POST /api/meetings/m1/transition": STALE });
  await screen.findByRole("button", { name: "Start meeting" });
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input: RequestInfo, init?: RequestInit) =>
    String(input) === "/api/meetings/m1"
      ? { ok: true, status: 200, json: async () => ({ ...MEETING, status: "in_progress", version: 2 }) }
      : ordinary(input, init));
  fireEvent.click(screen.getByRole("button", { name: "Start meeting" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Start meeting" }));
  expect(await screen.findByText("In progress")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(moves(server)).toHaveLength(1);
});

it("says so when the meeting could not be started", async () => {
  open({}, { fail: ["POST /api/meetings/m1/transition"] });
  fireEvent.click(await screen.findByRole("button", { name: "Start meeting" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Start meeting" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("The server said no.");
  expect(screen.getByText("Scheduled")).toBeInTheDocument();
});

it("adds notes to this meeting, with consent still to be given", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Add notes" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByLabelText("Meeting")).toHaveValue("m1");
  expect(dialog.getByRole("checkbox")).not.toBeChecked();
});

it("reads open actions again once a suggestion is recorded", async () => {
  const path = "/api/notes/suggestions/g1/approve";
  const server = open({}, { writes: { [`POST ${path}`]: { id: "g1", note_id: "k1", kind: "decision", suggested_text: "x", final_text: "x", quote: "q", status: "approved" } } });
  const reviews = () => server.mock.calls.filter(([url]) => String(url).includes("/pack-review?today=")).length;
  const row = (await screen.findByText("Launch in March")).closest("li")!;
  expect(reviews()).toBe(1);
  fireEvent.click(within(row).getByRole("button", { name: "Review" }));
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(reviews()).toBe(2));
});

it("offers nothing on a meeting that is over", async () => {
  open({ "GET /api/meetings/m1": [200, { ...MEETING, status: "completed" }] });
  expect(await screen.findByText("Completed")).toBeInTheDocument();
  expect(await screen.findByText("Launch in March")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Start|End|Add notes/ })).toBeNull();
});

it("offers a read-only member no way to change the meeting", async () => {
  open(
    { "GET /auth/context": [200, { principal_id: "p", name: "Pat", role: "investor", clearance: 1, workspace_id: "w", can_edit: false }] },
    {}, <SessionGate><MeetingViewPage /></SessionGate>,
  );
  expect(await screen.findByText("Launch in March")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Start meeting|Add notes/ })).toBeNull();
});

it.each([
  ["/api/agenda", /The agenda could not be loaded/, "This meeting has no agenda."],
  ["/api/packs", /The board pack could not be loaded/, "No board pack has been published for this meeting."],
  ["/api/meetings/m1/pack-review", /Open actions could not be loaded/, "No open actions."],
  ["/api/notes", /Meeting notes could not be loaded/, "No meeting notes yet."],
])("keeps the rest of the page when %s fails, and does not call it empty", async (path, said, empty) => {
  open({}, { fail: [path] });
  expect(await screen.findByText(said)).toBeInTheDocument();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.queryByText(empty)).toBeNull();
});

it("says a meeting that is not there is not there", async () => {
  mockId = "nope";
  open();
  expect(await screen.findByRole("heading", { name: "Meeting not found" })).toBeInTheDocument();
});
