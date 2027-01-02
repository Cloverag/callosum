/** What people found by using the product in a browser, on 2 January 2027. Each was a wrong word, a missing button or a lost click. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SESSION, serve, stubBrowser } from "../test-support/server";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import DashboardPage from "../src/app/dashboard/page";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import { OwnWords } from "../src/app/dashboard/own-words";
import { NeedsYou } from "../src/app/dashboard/needs-you";
import { IntakeDialog } from "../src/app/documents/intake-dialog";
import DocumentsPage from "../src/app/documents/page";
import FactsPage from "../src/app/facts/page";
import { Attendance } from "../src/app/meetings/[id]/attendance";
import MeetingViewPage from "../src/app/meetings/[id]/page";
import NotesPage from "../src/app/notes/page";
import PeoplePage from "../src/app/people/page";
import PreparePage from "../src/app/prepare/page";
import { AssistantView } from "../src/components/assistant/views";
import { SessionGate } from "../src/components/session-gate";
import Sidebar from "../src/components/Sidebar";
import { namedApart } from "../src/lib/board-members";
import { joinAliases, type GraphView } from "../src/lib/graph";
import { commitmentFields, settleFields } from "../src/lib/record-fields";
import { toldApart } from "../src/lib/utils";

jest.mock("next/navigation", () => ({ usePathname: () => "/x", useRouter: () => ({ push: jest.fn() }), useParams: () => ({ id: "m1" }) }));
beforeAll(() => stubBrowser());

type Answers = Record<string, unknown>;
const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, statusText: "", json: async () => body }) as Response;
/** The shared server, with some reads answered differently. */
function open(page: React.ReactNode, answers: Answers = {}, writes: Answers = {}) {
  const server = serve({ writes }) as jest.Mock;
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const path = String(input).split("?")[0];
    return (init?.method ?? "GET") === "GET" && path in answers ? answer(answers[path]) : ordinary(input, init);
  });
  render(<SessionGate>{page}</SessionGate>);
  return server;
}
const READER = { "/auth/context": { ...SESSION, role: "observer", clearance: 0, can_edit: false } };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

describe("a meeting", () => {
  it("can be cancelled on its own page, and says first what that closes", async () => {
    const cancelled = { id: "m1", title: "Q3 board", status: "cancelled", scheduled_start: day(1), scheduled_end: day(1), location: null, version: 2 };
    const server = open(<MeetingViewPage />, {}, { "POST /api/meetings/m1/transition": cancelled });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel meeting" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/You cannot undo this/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Keep the meeting" })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel meeting" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel meeting" })).toBeNull());
    expect(server.mock.calls.filter(([, i]) => i?.method === "POST").map(([, i]) => JSON.parse(i.body).new_status)).toEqual(["cancelled"]);
  });

  it("does not move a row when somebody is marked, so the next click is not for somebody else", async () => {
    const member = (id: string, full_name: string) => ({ id, full_name, principal_id: null, organization: null, role: "director", contact_email: null, voting: "voting", active: true, version: 1 });
    const here: object[] = [];
    const answers = { "/api/board-members": [member("b1", "Abe"), member("b2", "Bea"), member("b3", "Cal")], "/api/meetings/m1/attendees": here };
    open(<Attendance meetingId="m1" />, answers, { "POST /api/meetings/m1/attendees": {} });
    const rows = () => screen.getAllByRole("listitem").map((li) => li.textContent!.match(/Abe|Bea|Cal/)![0]);
    fireEvent.click(within(await screen.findByRole("group", { name: "Was Bea there?" })).getByRole("button", { name: "Absent" }));
    here.push({ id: "t2", meeting_id: "m1", board_member_id: "b2", name: "Bea", attendance: "absent", version: 1, recorded_by: null, recorded_at: day(0) });
    expect(await screen.findByRole("button", { name: "Correct: Bea" })).toBeInTheDocument();
    expect(rows()).toEqual(["Abe", "Bea", "Cal"]);
  });

  const was = { id: "m1", title: "Board", status: "draft", scheduled_start: day(3), scheduled_end: day(3.05), location: null, version: 1 } as never;
  function lose(now: object) {
    global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new TypeError("Failed to fetch");
      return answer({ ...(was as object), ...now });
    }) as unknown as typeof fetch;
    const done = { onClose: jest.fn(), onSaved: jest.fn() };
    render(<MeetingForm open editing={was} {...done} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Board, renamed" } });
    press("Save changes");
    return done;
  }
  it("is not called unsaved when only the answer was lost", async () => {
    const { onClose } = lose({ title: "Board, renamed", version: 2 });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it("is offered to be saved again when it was not", async () => {
    const { onClose } = lose({});
    expect(await screen.findByText(/may not have been saved. Save it again/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
  it("reads the calendar again after somebody else saved it, or Edit would open the old one", async () => {
    global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === "PATCH" ? answer({ error: { code: "stale_resource", detail: "meeting m1: expected version 1, current 2" } }, 409) : answer({ ...(was as object), version: 2 })) as unknown as typeof fetch;
    const onSaved = jest.fn();
    render(<MeetingForm open editing={was} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Mine" } });
    press("Save changes");
    expect(await screen.findByRole("button", { name: "Keep my changes" })).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });

  it("offers a published pack to open, and not to add to", async () => {
    const pack = { id: "p2", meeting_id: "m1", title: "Sent pack", status: "published", version_no: 1, version: 1, superseded_by_id: null, items: [], withheld_items: 0 };
    open(<PreparePage />, { "/api/packs": [pack] });
    expect(await screen.findByRole("link", { name: "Open the pack" })).toBeInTheDocument();
    expect(screen.queryByText("Add documents to the pack")).toBeNull();
  });
});

describe("somebody who only reads", () => {
  it("is not told that there is nothing, nor to do what they cannot", async () => {
    open(<DocumentsPage />, { ...READER, "/api/documents/page": { items: [], total: 0, next: null } });
    expect(await screen.findByText("No documents that you can read")).toBeInTheDocument();
    expect(screen.queryByText(/Add a transcript/)).toBeNull();
  });
  it("is told who approves", async () => {
    open(<><FactsPage /><NotesPage /><OwnWords facts={[]} names={3} /></>, READER);
    expect(await screen.findByText(/A founder, an admin or an executive checks each one/)).toBeInTheDocument();
    expect(screen.getByText(/until a founder, an admin or an executive approves it/)).toBeInTheDocument();
    expect(screen.getByText(/no approved fact that you can read yet/)).toBeInTheDocument();
    expect(screen.queryByText(/until you approve it/)).toBeNull();
  });
  it("is asked to read before a meeting, and to chase nobody", async () => {
    const server = open(<><NeedsYou counts={{ meetings: 2 }} /><AssistantView view="needs" say={() => {}} /></>, READER);
    expect(await screen.findByText("Read before a meeting")).toBeInTheDocument();
    expect(await screen.findByText("This is coming up:")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Chase|Settle|Prepare)/ })).toBeNull();
    expect(server.mock.calls.some(([url]) => String(url).startsWith("/api/commitments/page"))).toBe(false);
  });
});

it("says in which company somebody is", async () => {
  open(<Sidebar />);
  expect(await screen.findByText("Aster")).toBeInTheDocument();
});

it("says why no reminder can be sent", async () => {
  open(<CommitmentsPage />, { "/api/deliveries/channels": { reminder: true, task: false, task_name: null } });
  expect(await screen.findByText(/No reminder can be sent: the owner has no email address/)).toBeInTheDocument();
});

it("warns before an outcome is recorded for a meeting that has not come", async () => {
  open(<DecisionsPage />);
  const add = (await screen.findAllByRole("button", { name: "Add decision" }))[0];
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByLabelText("Outcome (optional)"), { target: { value: "approved" } });
  expect(form.queryByText(/which has not come yet/)).toBeNull(); // no meeting is chosen
  fireEvent.change(form.getByLabelText("Meeting"), { target: { value: "m1" } });
  expect(form.getByText(/Q3 board is planned for .+, which has not come yet/)).toBeInTheDocument();
});

it("warns that work from corrected notes may be on record, and says what an approval still needs", async () => {
  const served = (await (serve() as jest.Mock)("/api/notes")) as Response;
  const { notes } = await served.json();
  open(<NotesPage />, { "/api/notes": { withheld: 0, notes: [{ ...notes[0], corrects_id: "k0", corrected_by: "Pat", correction_reason: "Typo" }] } });
  const row = (await screen.findByText("Send the budget")).closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: "Review" }));
  expect(within(row).getByText(/These notes were corrected. If this work is already in/)).toBeInTheDocument();
  expect(within(row).getByText("Still needed: decision, owner, due date, or “No due date”")).toBeInTheDocument();
});

it("says that a second invitation stops the first, and what is wrong with an address", async () => {
  open(<PeoplePage />);
  fireEvent.click(await screen.findByRole("button", { name: /Invite/ }));
  const form = within(await screen.findByRole("dialog"));
  const email = form.getByLabelText("Email they sign in with");
  fireEvent.change(email, { target: { value: "ADA@example.com" } });
  expect(form.getByText(/A new link stops the one you sent before/)).toBeInTheDocument();
  fireEvent.change(email, { target: { value: "ada@example" } });
  expect(form.getByText(/Still needed: .*a whole email address/)).toBeInTheDocument();
});

it("does not take a source link that could never be opened", () => {
  serve();
  render(<IntakeDialog open onClose={() => {}} onIngested={() => {}} supersedes={null} />);
  const link = screen.getByLabelText("Source link (optional)");
  fireEvent.change(link, { target: { value: "drive.google.com/x" } });
  expect(screen.getByText(/a source link that starts with https:/)).toBeInTheDocument();
  fireEvent.change(link, { target: { value: "https://drive.google.com/x" } });
  expect(screen.queryByText(/a source link that starts with/)).toBeNull();
});

it("names another name once, also when it is there as two types", () => {
  const node = (id: string, label: string) => ({ id, label, type: "Topic", documentId: "d", document: "", degree: 0 });
  const same = (source: string) => ({ id: source, source, target: "t", sourceLabel: "", targetLabel: "", relation: "ALIAS_OF", quote: "q", documentId: "d", document: "" });
  const view = { nodes: [node("t", "Plan B"), node("a", "Plan Bee"), node("b", "Plan Bee"), node("c", "Plan B")], edges: [same("a"), same("b"), same("c")] } as unknown as GraphView;
  expect(joinAliases(view).nodes.map((n) => [n.label, n.also])).toEqual([["Plan B", ["Plan Bee"]]]);
});

it("tells two of one name apart, and leaves the others alone", () => {
  const items = [{ id: "1", t: "Hire", s: "deferred" }, { id: "2", t: "Hire", s: "passed" }, { id: "3", t: "Sell", s: "passed" }];
  expect(toldApart(items, (i) => i.t, (i) => i.s).map((o) => o.label)).toEqual(["Hire (deferred)", "Hire (passed)", "Sell"]);
});

it("offers no outcome that a cancelled meeting cannot have", () => {
  const ids = (status: string) => settleFields({ id: "m", title: "Board", status, scheduled_start: null, scheduled_end: null } as never)[0].options!.map((o) => o.id);
  expect(ids("cancelled")).toEqual(["deferred", "withdrawn"]);
  expect(ids("completed")).toContain("approved");
});

it("asks a reader to read for a meeting only when its pack is out", async () => {
  const meeting = (id: string, title: string) => ({ id, title, status: "scheduled", scheduled_start: day(5), scheduled_end: day(5.05), location: null, version: 1 });
  const meetings = [meeting("m1", "With a pack"), meeting("m2", "Without one"), meeting("m3", "Nothing in it for them")];
  const pack = (id: string, meeting_id: string, status: string, items: object[] = [{ id: "i" }]) => ({ id, meeting_id, title: id, status, version_no: 1, version: 1, superseded_by_id: null, items, withheld_items: 1 });
  open(<DashboardPage />, { ...READER, "/api/meetings": meetings, "/api/packs": [pack("p1", "m1", "published"), pack("p2", "m2", "draft"), pack("p3", "m3", "published", [])] });
  const row = (await screen.findByText("Read before a meeting")).closest("a")!;
  expect(row).toHaveAttribute("href", "/packs#p1");
  expect(row).toHaveTextContent(/With a pack.+1$/);
});

it("does not say a meeting decided nothing to somebody who may not see what it decided", async () => {
  open(<><MeetingViewPage /><EntityConflictsPage /></>, { ...READER, "/api/decisions": [], "/api/conflicts": [] });
  expect(await screen.findByText("No decision that you can read is recorded for this meeting.")).toBeInTheDocument();
  expect(screen.getByText(/a founder, an admin or an executive says here whether/)).toBeInTheDocument();
});

it("tells two people of one name apart, as owner and in the list of who was there", async () => {
  const member = (id: string, organization: string | null, active = true) => ({ id, full_name: "Renee Moss", principal_id: null, organization, role: "director", contact_email: null, voting: "voting", active, version: 1 });
  const two = [member("b1", "Alpha Fund"), member("b2", null)];
  expect(namedApart(two as never).map((m) => m.label)).toEqual(["Renee Moss (Alpha Fund, director)", "Renee Moss (director)"]);
  expect(commitmentFields(two as never).find((f) => f.label === "Owner")!.options!.map((o) => o.label)).toEqual(namedApart(two as never).map((m) => m.label));
  open(<Attendance meetingId="m1" />, { "/api/board-members": two, "/api/meetings/m1/attendees": [] });
  expect(await screen.findByRole("group", { name: "Was Renee Moss (Alpha Fund, director) there?" })).toBeInTheDocument();
});
