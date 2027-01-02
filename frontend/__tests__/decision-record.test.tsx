import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import DecisionPage from "../src/app/decisions/[id]/page";
import DecisionsPage from "../src/app/decisions/page";
import { SessionGate } from "../src/components/session-gate";
import { forgetReads } from "../src/lib/http";
import { forgetDrafts } from "../src/lib/kept";
import { SESSION, serve as serveAll } from "../test-support/server";
import { browser, inShell, violations } from "../test-support/a11y";

/** One decision's own page, the search on the list, and recording a position. */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions/x1", useRouter: () => ({ push: jest.fn() }), useParams: () => ({ id: "x1" }) }));

const T = "2026-07-01T09:00:00Z";
const decision = {
  id: "x1", meeting_id: "m1", agenda_item_id: null, title: "Adopt the plan", rationale: null, topic: null, requested_approval: null,
  owner_board_member_id: null, owner_name: null, effective_date: null, settled_at: null, settled_by: null, status: "proposed",
  superseded_by_id: null, sensitivity: 0, withheld_stances: 0, stances: [], version: 3, created_at: T, updated_at: T,
};
const record = {
  decision, meeting_title: "Q3 board", meeting_date: T,
  replaces: [{ id: "x0", title: "Old plan", status: "approved" }], replaced_by: { id: "x2", title: "Newer plan", status: "proposed" }, replaced_by_withheld: false,
  evidence: [{ id: "e1", document_id: "d1", document_title: "Board deck", quote: "Let us adopt it.", added_by: "Pat Lee", added_at: T }], evidence_withheld: 2,
  resolutions: [{ id: "r1", title: "Resolved to adopt", status: "draft" }], commitments: [], commitments_withheld: 1,
};
const graph = { documents: [], entities: [], relationships: [], total_entities: 0, total_relationships: 0, withheld_entities: 0, withheld_relationships: 0, truncated: false };
const member = (id: string, full_name: string, principal_id: string | null) => ({ id, full_name, principal_id, active: true });

let server: jest.Mock;
function serve({ role = "founder", can_edit = true, got = record as object } = {}) {
  server = jest.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://x").pathname;
    const body = path === "/auth/context" ? { ...SESSION, role, can_edit }
      : path === "/api/decisions/x1/record" ? got
      : path === "/api/decisions/page" ? { items: [decision], total: 1, counts: { proposed: 1, approved: 1 }, next: null }
      : path === "/api/decisions/topics" ? ["Pricing"]
      : path === "/api/decisions" ? [decision]
      : path === "/api/meetings" ? [{ id: "m1", title: "Q3 board", status: "scheduled", scheduled_start: T }]
      : path === "/api/board-members" ? [member("b1", "Pat Lee", SESSION.principal_id), member("b2", "Sam Roy", null)]
      : path === "/api/documents" ? [{ id: "d1", title: "Board deck" }]
      : path === "/api/graph" ? graph
      : {};
    return { ok: true, status: 200, statusText: "", json: async () => body } as Response;
  });
  global.fetch = server as unknown as typeof fetch;
  forgetReads();
}
const posts = () => server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [String(url), init.body && JSON.parse(init.body)]);
const asked = () => server.mock.calls.map(([url]) => String(url));
const dialog = async () => within(await screen.findByRole("dialog"));
const choose = (form: Awaited<ReturnType<typeof dialog>>, label: string, value: string) => fireEvent.change(form.getByLabelText(label), { target: { value } });
const open = (Page = DecisionPage) => render(<SessionGate><Page /></SessionGate>);

browser();

beforeEach(() => {
  forgetDrafts();
  window.history.replaceState(null, "", "/decisions");
});

it("says what is not recorded, what is withheld, and links both ways", async () => {
  serve();
  open();
  await screen.findByRole("heading", { level: 1, name: "Adopt the plan" });
  expect(screen.getAllByText("Not recorded")).toHaveLength(5);
  expect(screen.getByText("Not settled yet")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Old plan" })).toHaveAttribute("href", "/decisions/x0");
  expect(screen.getByRole("link", { name: "Newer plan" })).toHaveAttribute("href", "/decisions/x2");
  expect(screen.getByText("2 passages are above your clearance.")).toBeInTheDocument();
  expect(screen.getByText("1 commitment is above your clearance.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Resolved to adopt" })).toHaveAttribute("href", "/resolutions#r1");
  expect(screen.getByRole("link", { name: "Board deck" })).toHaveAttribute("href", "/documents/d1");
  expect(screen.getByText("Let us adopt it.")).toHaveClass("mark-found");
});

it("says so when the replacement is above the reader's clearance, and when a section is empty", async () => {
  serve({ got: { ...record, replaces: [], replaced_by: null, replaced_by_withheld: true, evidence: [], evidence_withheld: 0, resolutions: [], commitments_withheld: 0 } });
  open();
  expect(await screen.findByText(/It is above your clearance/)).toBeInTheDocument();
  expect(screen.getByText("No passages are attached yet.")).toBeInTheDocument();
  expect(screen.getByText("No resolutions or commitments yet.")).toBeInTheDocument();
});

it.each([["deferred", true], ["proposed", false]])("offers another replacement when the one proposed was %s: %s", async (status, offered) => {
  serve({ got: { ...record, decision: { ...decision, status: "approved", superseded_by_id: "x2" }, replaced_by: { id: "x2", title: "Newer plan", status } } });
  open();
  expect(await screen.findByText(offered ? /put off/ : /Replacement proposed/)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryAllByRole("button", { name: /^(Add evidence|Replace)/ })).toHaveLength(offered ? 2 : 1));
});

it("adds and removes evidence", async () => {
  serve();
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Add evidence" }));
  let form = await dialog();
  choose(form, "Document", "d1");
  choose(form, "The words", "Let us wait.");
  fireEvent.click(form.getByRole("button", { name: "Add evidence" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Remove: Let us adopt it." }));
  form = await dialog();
  fireEvent.click(form.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts()).toEqual([
    ["/api/decisions/x1/evidence", { document_id: "d1", quote: "Let us wait." }],
    ["/api/decisions/x1/evidence/e1/remove", undefined],
  ]);
});

it("gives a reader no way to change anything", async () => {
  serve({ role: "observer", can_edit: false });
  open();
  await screen.findByText("Let us adopt it.");
  for (const name of [/^Record/, /^Correct/, "Add evidence", /^Remove/]) expect(screen.queryByRole("button", { name })).toBeNull();
});

it("sends an effective date only with a passed outcome", async () => {
  serve();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /^Record outcome/ }));
  const form = await dialog();
  choose(form, "Effective date (optional)", "2026-08-01");
  choose(form, "What did the board decide?", "withdrawn");
  fireEvent.click(form.getByRole("button", { name: "Record outcome" }));
  await waitFor(() => expect(posts()).toEqual([["/api/decisions/x1/transition", { new_status: "withdrawn", expected_version: 3 }]]));
});

it("records a position for any director when the reader edits", async () => {
  serve();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /^Record a position/ }));
  const form = await dialog();
  choose(form, "Person", "b2");
  choose(form, "Position", "OPPOSED");
  fireEvent.click(form.getByRole("button", { name: "Record position" }));
  await waitFor(() => expect(posts()).toEqual([["/api/decisions/x1/stance", { board_member_id: "b2", stance: "OPPOSED", comment: null }]]));
});

it("offers a director only their own seat", async () => {
  serve({ role: "director", can_edit: false });
  open();
  fireEvent.click(await screen.findByRole("button", { name: /^Record a position/ }));
  const person = (await dialog()).getByLabelText("Person");
  expect(within(person).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose…", "Pat Lee"]);
});

it("sends the search to the server and keeps it in the address", async () => {
  serve();
  open(DecisionsPage);
  expect(await screen.findByRole("link", { name: "Adopt the plan" })).toHaveAttribute("href", "/decisions/x1");
  fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "Pricing" } });
  fireEvent.change(screen.getByLabelText("Meeting"), { target: { value: "m1" } });
  fireEvent.change(screen.getByLabelText("Search decisions"), { target: { value: "model b" } });
  // Before the search itself: a later change would take back a click on a link.
  expect(window.location.search).toBe("?q=model+b&topic=Pricing&meeting_id=m1");
  await waitFor(() => expect(asked()).toContain("/api/decisions/page?limit=50&q=model+b&topic=Pricing&meeting_id=m1"));
  expect(window.location.search).toBe("?q=model+b&topic=Pricing&meeting_id=m1");
  fireEvent.click(screen.getByRole("button", { name: /^Proposed/ }));
  expect(window.location.search).toBe("?status=proposed&q=model+b&topic=Pricing&meeting_id=m1");
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(window.location.search).toBe("");
});

it("brings a search back from the address", async () => {
  window.history.replaceState(null, "", "/decisions?topic=Pricing&q=plan");
  serve();
  open(DecisionsPage);
  await waitFor(() => expect(screen.getByLabelText("Search decisions")).toHaveValue("plan"));
  await waitFor(() => expect(asked()).toContain("/api/decisions/page?limit=50&q=plan&topic=Pricing"));
});

it("passes the accessibility checks inside the app", async () => {
  serveAll();
  await inShell(DecisionPage);
  await screen.findByRole("button", { name: "Add evidence" });
  expect(await violations()).toEqual([]);
});
