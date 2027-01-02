import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve, stubBrowser, type Switches } from "../test-support/server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";

/** The panel opens forms and lists. Only a person's click on "Save" or "Approve" may write. */

const push = jest.fn();
jest.mock("next/navigation", () => ({ usePathname: () => "/commitments", useRouter: () => ({ push }) }));

beforeAll(() => {
  let n = 0;
  Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => `t${n++}` }, configurable: true });
});
beforeEach(() => {
  push.mockReset();
  stubBrowser((query) => /1280|1024/.test(query)); // wide: the panel is a column
});

const writes = (server: ReturnType<typeof serve>) => server.mock.calls.filter(([, init]) => init?.method && init.method !== "GET").map(([url, init]) => `${init!.method} ${url}`);
const panel = () => within(screen.getByRole("complementary", { name: "Ask Meridian" }));
const say = async (text: string) => {
  fireEvent.change(panel().getByLabelText("Ask Meridian anything"), { target: { value: text } });
  await act(async () => fireEvent.keyDown(panel().getByLabelText("Ask Meridian anything"), { key: "Enter" }));
};

async function open(switches: Switches = {}, Page = CommitmentsPage, as: object = {}) {
  const server = serve(switches);
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const reply = await ordinary(input, init);
    // A director here sits on the board: Pat Lee's seat is theirs.
    if (String(input).startsWith("/api/board-members") && "role" in as && as.role === "director") {
      const [mine] = await reply.json();
      return { ...reply, json: async () => [{ ...mine, principal_id: "p" }, { ...mine, id: "b2", full_name: "Sam Roy", principal_id: "p2" }] } as Response;
    }
    // And somebody else owes something too.
    if (/^\/api\/commitments(\?|$)/.test(String(input)) && (init?.method ?? "GET") === "GET" && "role" in as && as.role === "director") {
      const [mine] = await reply.json();
      return { ...reply, json: async () => [mine, { ...mine, id: "c2", title: "Book the venue", owner_board_member_id: "b2" }] } as Response;
    }
    if (String(input) !== "/auth/context") return reply;
    const context = await reply.json();
    return { ...reply, json: async () => ({ ...context, ...as }) } as Response;
  });
  render(<SessionGate><AppShell><Page /></AppShell></SessionGate>);
  fireEvent.click(await screen.findByRole("button", { name: "Ask Meridian" }));
  return server;
}

it("adds a commitment only when the person saves the form, and refreshes the page beside it", async () => {
  const server = await open();
  await say("Add a commitment to print the badges");
  const form = within(await screen.findByRole("dialog"));
  expect(form.getByLabelText("What will be done")).toHaveValue("Print the badges");
  expect(writes(server)).toEqual([]);

  fireEvent.change(form.getByLabelText("Decision it belongs to"), { target: { value: "x2" } });
  fireEvent.change(form.getByLabelText("Owner"), { target: { value: "b1" } });
  const reads = () => server.mock.calls.filter(([url]) => String(url) === "/api/commitments").length;
  const before = reads();
  await act(async () => fireEvent.click(form.getByRole("button", { name: "Add commitment" })));
  expect(writes(server)).toEqual(["POST /api/commitments"]);
  expect(await screen.findByText(/Commitment added\./)).toBeInTheDocument();
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
});

it("shows one fact at a time and approves only the one that was clicked", async () => {
  const server = await open();
  await say("approve facts");
  fireEvent.click(await panel().findByRole("button", { name: "Approve: Pat Lee" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, approve: Pat Lee" }));
  await waitFor(() => expect(writes(server)).toEqual(["POST /api/facts/f1/approve"]));
  expect(panel().queryByRole("button", { name: /Plan B/ })).toBeNull();
});

it("offers a reader no way to add, and says why", async () => {
  const server = await open({}, CommitmentsPage, { role: "observer", clearance: 0, can_edit: false });
  expect(panel().queryByRole("button", { name: "Add a commitment" })).toBeNull();
  expect(panel().queryByRole("button", { name: "Add something" })).toBeNull();
  await say("add a commitment");
  expect(await panel().findByText(/Your role can read the record but not add to it/)).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
  await say("show commitments");
  expect(await panel().findByText("Send the forecast")).toBeInTheDocument();
  expect(panel().queryByRole("button", { name: /Record update/ })).toBeNull();
  expect(writes(server)).toEqual([]);
});

it("lets a director report on their own work, here and on the page, but not call it off or send it", async () => {
  const server = await open({}, CommitmentsPage, { role: "director", clearance: 3, can_edit: false });
  await say("show commitments");
  fireEvent.click(await panel().findByRole("button", { name: "Record update: Send the forecast" }));
  expect(panel().getByText("Book the venue")).toBeInTheDocument();
  expect(panel().queryByRole("button", { name: "Record update: Book the venue" })).toBeNull();
  const choices = within(await screen.findByRole("dialog")).getAllByRole("option").map((o) => o.textContent);
  expect(choices).toContain("In progress");
  expect(choices).not.toContain("Cancelled");
  const page = within(screen.getByRole("main"));
  expect(page.getByRole("button", { name: "Record update: Send the forecast", hidden: true })).toBeInTheDocument();
  expect(page.queryByRole("button", { name: /^(Correct|Remind|Create|Copy)/, hidden: true })).toBeNull();
  expect(writes(server)).toEqual([]);
});

it("finds the commitment said to be done, says what must come first, and records nothing by itself", async () => {
  const server = await open();
  await say("mark the forecast as done");
  expect(await panel().findByText(/It is open. Record that it has started/)).toBeInTheDocument();
  fireEvent.click(panel().getByRole("button", { name: "Record update: Send the forecast" }));
  expect(await screen.findByRole("dialog", { name: "Record an update" })).toHaveTextContent("Send the forecast");
  expect(writes(server)).toEqual([]);
});

it("offers three next questions after the reply, and asks the one that is pressed", async () => {
  await open();
  await say("Who opposed a decision, and what was their reason?");
  const next = await panel().findByRole("list", { name: "Ask next" });
  expect(within(next).getAllByRole("button")).toHaveLength(3);
  const first = within(next).getAllByRole("button")[0];
  const asked = first.textContent!;
  await act(async () => fireEvent.click(first));
  expect(await panel().findByText(asked, { selector: "p" })).toBeInTheDocument();
  await waitFor(() => expect(within(panel().getByRole("list", { name: "Ask next" })).queryByText(asked)).toBeNull());
});

it("lists what the reader owes, and nobody else's", async () => {
  await open({}, CommitmentsPage, { role: "director", clearance: 3, can_edit: false });
  await say("What do I owe?");
  expect(await panel().findByText(/^You have 1 commitment still open/)).toBeInTheDocument();
  expect(panel().getByText("Send the forecast")).toBeInTheDocument();
  expect(panel().queryByText("Book the venue")).toBeNull();
});

it("says why it lists nothing for a reader without a seat", async () => {
  await open({}, CommitmentsPage, { principal_id: "nobody" });
  await say("What do I owe?");
  expect(await panel().findByText(/You have no seat on the board here/)).toBeInTheDocument();
  expect(panel().queryByText("Send the forecast")).toBeNull();
});

it("shows the record under an answer that cites nothing, also when the AI does not say it gave up", async () => {
  const reply = { text: "The documents do not say.", abstained: false, withheld: 0, graph_facts: [], evidence: [{ document_id: "d1", document_title: "Board deck", replaced: false }] };
  await open({ writes: { "POST /api/ask": reply } });
  await say("Why did we want to hire a CFO?");
  expect(await panel().findByText("The documents do not say.")).toBeInTheDocument();
  expect(await panel().findByRole("link", { name: "Hire a CFO" })).toHaveAttribute("href", "/decisions/x2");
});

it("opens a page it is asked for", async () => {
  await open();
  await say("open board packs");
  expect(push).toHaveBeenCalledWith("/packs");
});

it("shows matching records when the AI is down, and does not call them an answer", async () => {
  await open({ fail: ["POST /api/ask"] });
  await say("Why did we want to hire a CFO?");
  expect(await panel().findByText(/so I looked in the record myself/)).toBeInTheDocument();
  expect(panel().getByRole("link", { name: "Hire a CFO" })).toHaveAttribute("href", "/decisions/x2");
  expect(panel().getByRole("button", { name: "Ask again" })).toBeInTheDocument();
  expect(panel().queryByRole("button", { name: "Copy" })).toBeNull();
});

it("offers what can be asked when the AI is down and nothing matches", async () => {
  await open({ fail: ["POST /api/ask"] });
  await say("Zebra umbrella?");
  expect(await panel().findByText(/No approved record uses these words/)).toBeInTheDocument();
  expect(within(await panel().findByRole("list", { name: "Ask next" })).getAllByRole("button")).toHaveLength(3);
});

it("says who decided what without the AI", async () => {
  const server = await open();
  await say("What has the board decided, and who approved it?");
  expect(await panel().findByText("The board has passed 1 decision.")).toBeInTheDocument();
  expect(panel().getByRole("link", { name: "Hire a CFO" })).toBeInTheDocument();
  expect(server.mock.calls.map(([url]) => String(url))).not.toContain("/api/ask");
});

it("keeps what the record says beside an answer that found nothing in the documents", async () => {
  const server = await open();
  const ordinary = server.getMockImplementation()!;
  const nothing = { text: "No source answers that.", abstained: true, withheld: 0, graph_facts: [], evidence: [] };
  server.mockImplementation((input, init) => (String(input) === "/api/ask" ? Promise.resolve({ ok: true, status: 200, json: async () => nothing } as Response) : ordinary(input, init)));
  await say("Why did we hire a CFO?");
  expect(await panel().findByText("No source answers that.")).toBeInTheDocument();
  expect(await panel().findByRole("link", { name: "Hire a CFO" })).toBeInTheDocument();
});

it("drops an answer that lands after Stop", async () => {
  const server = await open();
  const ordinary = server.getMockImplementation()!;
  let land: (r: Response) => void = () => {};
  server.mockImplementation((input, init) => (String(input) === "/api/ask" ? new Promise((r) => (land = r)) : ordinary(input, init)));
  await say("Who approved the lease?");
  fireEvent.click(panel().getByRole("button", { name: "Stop" }));
  await act(async () => land({ ok: true, status: 200, json: async () => ({ text: "Late.", abstained: false, withheld: 0, graph_facts: [], evidence: [] }) } as Response));
  expect(panel().getByText(/Stopped/)).toBeInTheDocument();
  expect(panel().queryByText("Late.")).toBeNull();
});

it("is asked from the first page too", async () => {
  serve();
  render(<SessionGate><AppShell><DashboardPage /></AppShell></SessionGate>);
  fireEvent.change(await screen.findByLabelText("Ask about your board, or say what to do"), { target: { value: "What needs me?" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ask" })));
  expect(await panel().findByText("1 commitment overdue")).toBeInTheDocument();
  expect(panel().getByText("3 facts to approve")).toBeInTheDocument();
});

/** A commitment always belongs to a decision, so the way to a missing one starts in the form and ends back in it. */
it("adds the decision a promise needs, and comes back to the promise as it was left", async () => {
  const made = { id: "x9", title: "Hire two people", status: "proposed", stances: [], withheld_stances: 0 };
  const server = await open({ writes: { "POST /api/decisions": made } });
  await say("Pat will send the hiring plan by Friday");
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Add a commitment" })).getByRole("button", { name: /Add the decision/ }));

  const decision = within(await screen.findByRole("dialog", { name: "Add the decision first" }));
  fireEvent.change(decision.getByLabelText("Meeting"), { target: { value: "m1" } });
  fireEvent.change(decision.getByLabelText("Decision"), { target: { value: "Hire two people" } });
  await act(async () => fireEvent.click(decision.getByRole("button", { name: "Add decision" })));

  const back = within(await screen.findByRole("dialog", { name: "Add a commitment" }));
  expect(back.getByLabelText("What will be done")).toHaveValue("Send the hiring plan");
  expect(back.getByLabelText("Owner")).toHaveValue("b1");
  expect(back.getByLabelText(/Due date/)).not.toHaveValue("");
  expect(back.getByLabelText("Decision it belongs to")).toHaveValue("x9");
  expect(writes(server)).toEqual(["POST /api/decisions"]);
  // Two answers later, it would still be lost by a stray Escape without this.
  fireEvent.click(back.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByText("Discard what you typed?")).toBeInTheDocument();
});

/** A short question is about the one before it. */
it("carries the last question into one that leans on it", async () => {
  const server = await open({ fail: ["POST /api/ask"] });
  await say("Why did we reject Pricing Model B?");
  await say("Who was against it?");
  const asked = server.mock.calls.filter(([url]) => String(url).endsWith("/ask")).map(([, init]) => JSON.parse(String(init!.body)).question);
  expect(asked).toEqual(["Why did we reject Pricing Model B?", "Why did we reject Pricing Model B? Who was against it?"]);
});
