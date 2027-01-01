import type { ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import { forgetDrafts } from "../src/lib/kept";

/** Every change by hand says who, when and why, and shows the old words (FR-LIVE-04). */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions", useRouter: () => ({ push: jest.fn() }) }));

beforeEach(forgetDrafts);

const card = (id: string) => within(document.getElementById(id)!);
const sent = (server: jest.Mock, method: string) =>
  server.mock.calls.filter(([, init]) => init?.method === method).map(([url, init]) => [String(url), JSON.parse(init.body)]);

async function open(Page: ComponentType, title: string, name: string, id?: string, switches = {}) {
  const server = serve(switches) as unknown as jest.Mock;
  render(<Page />);
  await screen.findByText(title);
  // Each button names its record after the verb, so a list of them can be told apart by ear.
  const button = { name: (n: string) => n === name || n.startsWith(`${name}: `) };
  fireEvent.click(id ? card(id).getByRole("button", button) : await screen.findByRole("button", button));
  const dialog = within(await screen.findByRole("dialog"));
  const type = (field: string, value: string) => fireEvent.change(dialog.getByLabelText(field), { target: { value } });
  return { server, dialog, type, save: () => dialog.getByRole("button", { name: /^(Save|(Add|Record|Replace|Give|Change|Take|Mark|Finalise|Remove)\b.*)$/ }) };
}

it("corrects a decision only with a reason, and sends only what moved", async () => {
  const { server, type, save } = await open(DecisionsPage, "Adopt the plan", "Correct", "x1");
  expect(save()).toBeDisabled();
  type("Decision", "Adopt the new plan");
  expect(save()).toBeDisabled();
  type("Why are you changing it?", "Wrong plan");
  type("Decision", "Adopt the plan ");
  expect(save()).toBeDisabled(); // a trailing space is not a change
  type("Decision", "Adopt the new plan");
  fireEvent.click(save());
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(sent(server, "PATCH")).toEqual([["/api/decisions/x1", { expected_version: 1, reason: "Wrong plan", title: "Adopt the new plan" }]]);
  expect(screen.getByText("Correction saved.")).toBeInTheDocument();
});

it("clears an optional field instead of sending an empty one", async () => {
  const { server, type, save } = await open(CommitmentsPage, "Send the forecast", "Correct", "c1");
  type("Due date (optional)", "");
  type("Why are you changing it?", "No deadline was agreed");
  fireEvent.click(save());
  await waitFor(() => expect(sent(server, "PATCH")).toEqual([
    ["/api/commitments/c1", { expected_version: 1, reason: "No deadline was agreed", due_date: null }],
  ]));
});

it("adds a decision by hand, choosing nothing for the writer", async () => {
  const { server, dialog, type, save } = await open(DecisionsPage, "Adopt the plan", "Add decision");
  expect(dialog.getByLabelText("Meeting")).toHaveValue("");
  expect(dialog.queryByLabelText("Why are you changing it?")).toBeNull();
  type("Decision", "Hire two engineers");
  expect(save()).toBeDisabled();
  type("Meeting", "m1");
  fireEvent.click(save());
  await waitFor(() => expect(sent(server, "POST")).toEqual([
    ["/api/decisions", { meeting_id: "m1", title: "Hire two engineers", rationale: null, topic: null, requested_approval: null, owner_board_member_id: null, effective_date: null }],
  ]));
});

it("adds a commitment by hand, with its decision and owner", async () => {
  const { server, type, save } = await open(CommitmentsPage, "Send the forecast", "Add commitment");
  type("What will be done", "Book the venue");
  type("Decision it belongs to", "x1");
  expect(save()).toBeDisabled();
  type("Owner", "b1");
  type("Due date (optional)", "2027-02-01");
  fireEvent.click(save());
  await waitFor(() => expect(sent(server, "POST")).toEqual([
    ["/api/commitments", { decision_id: "x1", title: "Book the venue", owner_board_member_id: "b1", due_date: "2027-02-01", accountable_team: null, detail: null }],
  ]));
});

it("keeps what was typed when a save fails", async () => {
  const { dialog, type, save } = await open(DecisionsPage, "Adopt the plan", "Correct", "x1", { fail: ["PATCH /api/decisions/x1"] });
  type("Decision", "Another plan");
  type("Why are you changing it?", "Wrong plan");
  fireEvent.click(save());
  expect(await dialog.findByRole("alert")).toHaveTextContent("That was not saved. The server said no.");
  expect(dialog.getByLabelText("Decision")).toHaveValue("Another plan");
});

it("never saves over a change it has not shown", async () => {
  const { server, dialog, type, save } = await open(DecisionsPage, "Adopt the plan", "Correct", "x1");
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input: RequestInfo, init?: RequestInit) =>
    init?.method === "PATCH"
      ? { ok: false, status: 409, statusText: "", json: async () => ({ error: { code: "stale_resource", detail: "expected version 1, current 2" } }) }
      : ordinary(input, init));
  const reads = () => server.mock.calls.filter(([url, init]) => String(url).startsWith("/api/decisions/page") && !init?.body).length;
  const before = reads();
  type("Decision", "Another plan");
  type("Why are you changing it?", "Wrong plan");
  fireEvent.click(save());
  expect(await dialog.findByRole("alert")).toHaveTextContent(/Someone else changed this/);
  await waitFor(() => expect(reads()).toBe(before + 1));
  // The list behind the form is fresh now. Pressing Save again must still be refused.
  fireEvent.click(save());
  await waitFor(() => expect(sent(server, "PATCH")).toHaveLength(2));
  expect(sent(server, "PATCH").map(([, body]) => body.expected_version)).toEqual([1, 1]);
});

it("shows where a decision came from and what it said before", async () => {
  serve();
  render(<DecisionsPage />);
  await screen.findByText("Adopt the plan");
  fireEvent.click(card("x1").getByRole("button", { name: /^History/ }));
  expect(await card("x1").findByText("Title changed from “Adopt the pan” to “Adopt the plan”")).toBeInTheDocument();
  expect(card("x1").getByText("Rationale added: “It is cheaper.”")).toBeInTheDocument();
  for (const said of ["Sam Roy", "Jul 1, 2026", "Reason: Typo", "Adopt the plan, then."])
    expect(card("x1").getByText(said)).toBeInTheDocument();
});

it("shows people and dates, not ids, and does not invent a missing name", async () => {
  serve();
  render(<CommitmentsPage />);
  await screen.findByText("Send the forecast");
  fireEvent.click(card("c1").getByRole("button", { name: /^History/ }));
  expect(await card("c1").findByText("Owner changed from “Owner not in the visible directory” to “Pat Lee”")).toBeInTheDocument();
  expect(card("c1").getByText("Due date removed. It said “Jan 1, 2026”")).toBeInTheDocument();
  expect(card("c1").getByText(/Name not recorded/)).toBeInTheDocument();
});

it("does not call a history that failed to load empty", async () => {
  serve({ fail: ["/api/decisions/x1/history"] });
  render(<DecisionsPage />);
  await screen.findByText("Adopt the plan");
  fireEvent.click(card("x1").getByRole("button", { name: /^History/ }));
  expect(await card("x1").findByRole("alert")).toHaveTextContent("The history could not be loaded.");
  expect(screen.queryByText("No corrections on record.")).toBeNull();
});

it("offers Correct only where the server would accept it", async () => {
  serve();
  render(<DecisionsPage />);
  await screen.findByText("Hire a CFO");
  expect(card("x1").getByRole("button", { name: /^Correct: / })).toBeInTheDocument();
  expect(card("x2").queryByRole("button", { name: /^Correct: / })).toBeNull(); // approved
});

it.each([["decisions", DecisionsPage, "Adopt the plan"], ["commitments", CommitmentsPage, "Send the forecast"]])(
  "%s: a read-only member can read the history and change nothing", async (_n, Page, title) => {
    const server = serve() as unknown as jest.Mock;
    const ordinary = server.getMockImplementation()!;
    server.mockImplementation(async (input: RequestInfo, init?: RequestInit) =>
      String(input) === "/auth/context"
        ? { ok: true, status: 200, json: async () => ({ principal_id: "p", name: "Pat", role: "investor", clearance: 1, workspace_id: "w", can_edit: false }) }
        : ordinary(input, init));
    render(<SessionGate><Page /></SessionGate>);
    await screen.findByText(title);
    expect(screen.getAllByRole("button", { name: /^History/ })).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Correct|^Add / })).toBeNull();
  });
