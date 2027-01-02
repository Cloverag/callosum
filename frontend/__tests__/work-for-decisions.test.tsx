import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import DashboardPage from "../src/app/dashboard/page";
import DecisionPage from "../src/app/decisions/[id]/page";
import { SessionGate } from "../src/components/session-gate";
import { forgetDrafts } from "../src/lib/kept";
import { todayLocal } from "../src/lib/commitments";
import { addDays, dayKey } from "../src/lib/calendar";
import { SESSION, serve } from "../test-support/server";

/** Every passed decision gets work or a reason for none, and each reader sees their own open work. */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions/x1", useRouter: () => ({ push: jest.fn() }), useParams: () => ({ id: "x1" }) }));

const T = "2026-07-01T09:00:00Z";
const decision = {
  id: "x1", meeting_id: "m1", agenda_item_id: null, title: "Adopt the plan", rationale: null, topic: null, requested_approval: null,
  owner_board_member_id: null, owner_name: null, effective_date: null, settled_at: T, settled_by: "Pat Lee", status: "approved",
  superseded_by_id: null, sensitivity: 0, withheld_stances: 0, stances: [], version: 3, created_at: T, updated_at: T,
};
const record = {
  decision, meeting_title: "Q3 board", meeting_date: T, replaces: [], replaced_by: null, replaced_by_withheld: false,
  evidence: [], evidence_withheld: 0, resolutions: [], commitments: [] as object[], commitments_withheld: 0, no_work: null as object | null,
};
const work = (id: string, status: string) => ({ id, title: `Task ${id}`, status, owner_name: "Pat Lee", due_date: null });

function start(answers: Record<string, unknown>, session: object = {}) {
  const server = serve();
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const path = String(input).split("?")[0];
    const body = path === "/auth/context" ? { ...SESSION, ...session } : (init?.method ?? "GET") === "GET" ? answers[path] : undefined;
    return body === undefined ? ordinary(input, init) : ({ ok: true, status: 200, statusText: "", json: async () => body } as Response);
  });
  return server as unknown as jest.Mock;
}
const READER = { role: "observer", can_edit: false };
const posts = (server: jest.Mock) =>
  server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [String(url), init.body && JSON.parse(init.body)]);
const show = (got: object, session?: object) => {
  const server = start({ "/api/decisions/x1/record": got }, session);
  render(<SessionGate><DecisionPage /></SessionGate>);
  return server;
};
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(forgetDrafts);

it("asks why no work is needed", async () => {
  const server = show({ ...record, commitments: [work("c9", "cancelled")] });
  fireEvent.click(await screen.findByRole("button", { name: "No work is needed" }));
  const form = await dialog();
  const save = form.getByRole("button", { name: "No work is needed" });
  expect(save).toBeDisabled();
  fireEvent.change(form.getByLabelText("Why"), { target: { value: "It only sets a rule." } });
  fireEvent.click(save);
  await screen.findByText("Recorded: no work is needed.");
  expect(posts(server)).toEqual([["/api/decisions/x1/no-work", { reason: "It only sets a rule." }]]);
});

it("adds a commitment to this decision", async () => {
  const server = show(record);
  fireEvent.click(await screen.findByRole("button", { name: "Add commitment" }));
  const form = await dialog();
  expect(form.getByLabelText("Decision it belongs to")).toHaveValue("x1");
  fireEvent.change(form.getByLabelText("What will be done"), { target: { value: "Tell the bank" } });
  fireEvent.change(form.getByLabelText("Owner"), { target: { value: "b1" } });
  fireEvent.click(form.getByRole("button", { name: "Add commitment" }));
  await screen.findByText("Commitment added.");
  expect(posts(server)[0]).toEqual(["/api/commitments", expect.objectContaining({ decision_id: "x1", title: "Tell the bank" })]);
});

const excused = { ...record, no_work: { reason: "It only sets a rule.", said_by: "Sam Roy", said_at: T } };

it("shows the reason, and lifts it only after a confirmation", async () => {
  const server = show(excused);
  expect(await screen.findByText(/^No work is needed: It only sets a rule\. Said by Sam Roy, Jul 1, 2026\.$/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add commitment" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Work is needed after all" }));
  const form = await dialog();
  expect(posts(server)).toEqual([]);
  fireEvent.click(form.getByRole("button", { name: "Work is needed after all" }));
  await waitFor(() => expect(posts(server)).toEqual([["/api/decisions/x1/no-work/lift", undefined]]));
});

it.each([
  ["work", { ...record, commitments: [work("c1", "open")] }],
  ["work above the reader's clearance", { ...record, commitments_withheld: 1 }],
  ["no outcome yet", { ...record, decision: { ...decision, status: "proposed" } }],
])("offers neither for a decision with %s", async (_name, got) => {
  show(got);
  await screen.findByRole("heading", { name: "Carried out by" });
  await screen.findByRole("button", { name: /^(Record outcome|Replace)/ });
  for (const name of ["Add commitment", "No work is needed"]) expect(screen.queryByRole("button", { name })).toBeNull();
});

it.each([["bare", record], ["excused", excused]])("gives a reader no button on a %s decision", async (_name, got) => {
  show(got, READER);
  await screen.findByRole("heading", { name: "Carried out by" });
  for (const name of ["Add commitment", "No work is needed", "Work is needed after all"]) expect(screen.queryByRole("button", { name })).toBeNull();
});

it("says that a replaced decision still has open commitments", async () => {
  show({ ...record, decision: { ...decision, status: "superseded" }, commitments: [work("c1", "open"), work("c2", "blocked"), work("c3", "completed")] });
  expect(await screen.findByText("This decision was replaced, and 2 commitments of it are still open.")).toBeInTheDocument();
});

const bare = { items: [1, 2, 3, 4, 5].map((n) => ({ id: `w${n}`, title: `Passed ${n}`, meeting_id: "m1", meeting_title: "Q3 board", settled_at: T })), withheld: 2 };

it("dashboard: names the first passed decisions without work, and says what is hidden", async () => {
  start({ "/api/decisions/without-work": bare });
  render(<SessionGate><DashboardPage /></SessionGate>);
  expect(await screen.findByRole("link", { name: "Passed 1" })).toHaveAttribute("href", "/decisions/w1");
  expect(screen.getByRole("link", { name: "Passed 3" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Passed 4" })).toBeNull();
  expect(screen.getByRole("link", { name: "See all passed decisions" })).toHaveAttribute("href", "/decisions?status=approved");
  expect(screen.getByText("2 more below these, 2 more above your clearance")).toBeInTheDocument();
});

const soon = dayKey(addDays(new Date(), 3));
const mine = {
  reminder_days: 7,
  items: [
    { id: "c1", title: "Send the forecast", status: "blocked", due_date: "2026-01-01", decision_id: "x1", decision_title: "Adopt the plan", reasons: ["overdue", "blocked"] },
    { id: "c2", title: "Tell the bank", status: "open", due_date: soon, decision_id: "x2", decision_title: "Hire a CFO", reasons: ["due_soon", "changed", "decision_replaced"] },
  ],
};

it("dashboard: a reader sees their own commitments with the reasons, and nothing to decide", async () => {
  const server = start({ "/api/decisions/without-work": bare, "/api/commitments/mine": mine }, READER);
  render(<SessionGate><DashboardPage /></SessionGate>);
  expect(await screen.findByRole("heading", { name: "Your commitments" })).toBeInTheDocument();
  expect(screen.getByText("Overdue. Blocked")).toBeInTheDocument();
  expect(screen.getByText("Due in 3 days. Changed by somebody else. Its decision was replaced")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Tell the bank" })).toHaveAttribute("href", "/commitments#c2");
  expect(screen.getByRole("link", { name: "Hire a CFO" })).toHaveAttribute("href", "/decisions/x2");
  expect(screen.queryByText("Give passed decisions their work")).toBeNull();
  const asked = server.mock.calls.map(([url]) => String(url));
  expect(asked).toContain(`/api/commitments/mine?today=${todayLocal()}`);
  expect(asked).not.toContain("/api/decisions/without-work");
});

it("dashboard: says nothing when there is no work of the reader's own", async () => {
  start({});
  render(<DashboardPage />);
  await screen.findByRole("link", { name: /Chase overdue commitments/ });
  expect(screen.queryByText("Your commitments")).toBeNull();
});
