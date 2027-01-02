import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { SESSION, onePage, serve, stubBrowser } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import CommitmentsPage from "../src/app/commitments/page";

/** Nothing leaves Meridian until a person has seen the exact words. */

jest.mock("next/navigation", () => ({ usePathname: () => "/commitments", useRouter: () => ({ push: jest.fn() }) }));
beforeAll(() => stubBrowser());

const ON = { reminder: true, task: true, task_name: "Linear" };
const OFF = { reminder: false, task: false, task_name: null };
const member = (id: string, full_name: string, contact_email: string | null) => ({
  id, full_name, contact_email, principal_id: null, organization: null, role: "director", voting: "voting", active: true, version: 1,
});
const MEMBERS = [member("b1", "Pat Lee", "pat@example.com"), member("b9", "Lee Poe", null)];
const WORDS = { recipient: "pat@example.com", subject: "Due: Send the forecast", body: "Your commitment is overdue." };
const delivery = (id: string, status: string, more: object = {}) => ({
  id, kind: "reminder", status, recipient: "pat@example.com", confirmed_by: "Sam Roy", confirmed_at: "2026-07-01T09:00:00Z",
  attempts: 1, last_error: null, external_id: null, external_url: null, finished_at: null, ...more,
});
const commitment = (more: object = {}) => ({
  id: "c1", decision_id: "x1", decision_title: "Adopt the plan", decision_status: "approved", owner_board_member_id: "b1", accountable_team: null,
  title: "Send the forecast", detail: null, due_date: "2026-01-01", status: "open", completed_at: null, sensitivity: 0, version: 1,
  updates: [{ id: "u1", note: "Started.", new_status: null, author_board_member_id: null, written_by: null, created_at: "2026-07-01T09:00:00Z" }],
  deliveries: [] as object[], ...more,
});

function open({ channels = ON as object, record = commitment(), canEdit = true } = {}) {
  const server = serve({ writes: { "POST /api/deliveries/preview": WORDS } });
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const asked = String(input).split("?")[0];
    const answer = (body: unknown) => ({ ok: true, status: 200, statusText: "", json: async () => body }) as Response;
    if (asked === "/api/deliveries/channels") return answer(channels);
    if (asked === "/api/board-members") return answer(MEMBERS);
    if (asked === "/api/commitments/page") return answer(onePage([record], String(input)));
    if (asked === "/auth/context" && !canEdit) return answer({ ...SESSION, role: "observer", can_edit: false });
    return ordinary(input, init);
  });
  render(<SessionGate><CommitmentsPage /></SessionGate>);
  return server as jest.Mock;
}
const writes = (server: jest.Mock) => server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, init.body && JSON.parse(init.body)]);

it("shows the exact words and sends nothing until Send this", async () => {
  const server = open();
  fireEvent.click(await screen.findByRole("button", { name: "Send a reminder: Send the forecast" }));
  const dialog = within(await screen.findByRole("dialog"));
  for (const text of Object.values(WORDS)) expect(dialog.getByText(text)).toBeInTheDocument();
  expect(dialog.queryByRole("textbox")).not.toBeInTheDocument();
  expect(writes(server)).toEqual([["/api/deliveries/preview", { commitment_id: "c1", kind: "reminder" }]]);
  fireEvent.click(dialog.getByRole("button", { name: "Send this" }));
  await waitFor(() => expect(writes(server)).toContainEqual(["/api/deliveries", { commitment_id: "c1", kind: "reminder", ...WORDS }]));
});

it("does not say a reminder was not sent when it cannot know", async () => {
  const server = open();
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    if (String(input) === "/api/deliveries") throw new TypeError("the network is gone");
    return ordinary(input, init);
  });
  fireEvent.click(await screen.findByRole("button", { name: "Send a reminder: Send the forecast" }));
  const reads = () => server.mock.calls.filter(([url]) => String(url).startsWith("/api/commitments/page")).length;
  const before = reads();
  fireEvent.click(await screen.findByRole("button", { name: "Send this" }));
  expect(await screen.findByText(/this may have been sent/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send this" })).not.toBeInTheDocument();
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
});

it("copies a reminder that names nothing when the work is restricted", async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  open({ channels: OFF, record: commitment({ sensitivity: 3 }) });
  const copy = await screen.findByRole("button", { name: /^Copy reminder/ });
  await act(async () => fireEvent.click(copy));
  const [[words]] = writeText.mock.calls;
  expect(words).toMatch(/one of yours was due on/);
  expect(words).not.toMatch(/forecast|Adopt/);
});

it("says who wrote an update, links the decision, and says it was replaced", async () => {
  open({ record: commitment({ decision_status: "superseded" }) });
  expect(await screen.findByRole("link", { name: "Adopt the plan" })).toHaveAttribute("href", "/decisions/x1");
  expect(screen.getByText("Its decision was replaced")).toBeInTheDocument();
  expect(screen.getByText(/Name not recorded/)).toBeInTheDocument();
});

it("with the channels off offers no send, and keeps Copy reminder", async () => {
  open({ channels: OFF });
  expect(await screen.findByRole("button", { name: /Copy reminder/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Send/ })).not.toBeInTheDocument();
});

it("says each state in words, asks before repeating an unclear one, and links only https", async () => {
  const server = open({
    record: commitment({
      deliveries: [
        delivery("v1", "unclear", { last_error: "The line dropped" }),
        delivery("v2", "failed", { last_error: "Refused" }),
        delivery("v3", "cancelled", { last_error: "The work was closed" }),
        delivery("v4", "delivered", { finished_at: "2026-07-02T09:00:00Z" }),
        delivery("v5", "delivered", { kind: "task", recipient: "Linear", external_url: "https://linear.app/T-1" }),
        delivery("v7", "cancelled"),
        delivery("v8", "waiting", { last_error: "The mail server could not be reached." }),
        delivery("v9", "delivered", { kind: "task", recipient: "Linear", external_id: "T-9" }),
        delivery("v6", "cancelled", { kind: "task", last_error: "x", external_url: "javascript:alert(1)" }),
      ],
    }),
  });
  const list = within(await screen.findByRole("list", { name: "Sent from this commitment" }));
  await waitFor(() => expect(list.getAllByText("Task in Linear")).toHaveLength(3));
  expect(list.getByText(/Not sent yet: The mail server could not be reached. It is tried again/)).toBeInTheDocument();
  expect(list.getByText(/Its number there is T-9/)).toBeInTheDocument();
  expect(list.getByText(/It may or may not have arrived: The line dropped/)).toBeInTheDocument();
  expect(list.getByText(/Not sent: Refused/)).toBeInTheDocument();
  expect(list.getByText(/Cancelled: The work was closed/)).toBeInTheDocument();
  expect(list.queryByText(/null/)).not.toBeInTheDocument(); // cancelled by a person, so without a reason
  expect(list.getByText(/Sent to pat@example.com on .* by Sam Roy/)).toBeInTheDocument();
  expect(list.getAllByRole("link")).toHaveLength(1);
  expect(list.getByRole("link", { name: "Open the task" })).toHaveAttribute("rel", "noopener noreferrer");
  // A live task is on record, so no second one is offered.
  expect(screen.queryByRole("button", { name: /^Send to Linear/ })).not.toBeInTheDocument();
  fireEvent.click(list.getAllByRole("button", { name: "Send again" })[0]);
  expect(await screen.findByText(/it could arrive twice/)).toBeInTheDocument();
  expect(writes(server)).toEqual([]);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send again" }));
  await waitFor(() => expect(writes(server)).toEqual([["/api/deliveries/v1/retry", undefined]]));
});

it("offers only what the server would take", async () => {
  // Nobody to write to: the copied text is the way that is left. Restricted work goes to no other system.
  open({ record: commitment({ owner_board_member_id: "b9", sensitivity: 2 }) });
  expect(await screen.findByRole("button", { name: /^Record update/ })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: /Copy reminder/ })).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: /^Send/ })).not.toBeInTheDocument();
});

it("cancels a waiting one", async () => {
  const server = open({ record: commitment({ deliveries: [delivery("v1", "waiting")] }) });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel sending" }));
  await waitFor(() => expect(writes(server)).toEqual([["/api/deliveries/v1/cancel", undefined]]));
});

it("shows a reader without edit rights what was sent, and no way to send", async () => {
  open({ canEdit: false, record: commitment({ deliveries: [delivery("v1", "failed", { last_error: "Refused" }), delivery("v2", "waiting")] }) });
  expect(await screen.findByText(/Not sent: Refused/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^(Send|Cancel sending|Copy reminder)/ })).not.toBeInTheDocument();
});

it("looks again by itself while something is on its way, and stops when it has arrived", async () => {
  jest.useFakeTimers();
  try {
    const record = commitment();
    record.deliveries = [delivery("v1", "waiting", { attempts: 0 })];
    const server = open({ record });
    const reads = () => server.mock.calls.filter(([url]) => String(url).startsWith("/api/commitments/page")).length;
    await screen.findByText(/Waiting to be sent/);
    const before = reads();
    record.deliveries = [delivery("v1", "delivered")];
    await act(() => jest.advanceTimersByTimeAsync(5000));
    await screen.findByText(/Sent to pat@example.com/);
    const after = reads();
    expect(after).toBeGreaterThan(before);
    await act(() => jest.advanceTimersByTimeAsync(20000));
    expect(reads()).toBe(after);
  } finally {
    jest.useRealTimers();
  }
});
