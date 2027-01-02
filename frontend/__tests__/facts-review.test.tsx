import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import FactsPage from "../src/app/facts/page";
import MeetingViewPage from "../src/app/meetings/[id]/page";

/** P7: a rejection can say why and can be taken back; a meeting lists its resolutions. */

jest.mock("next/navigation", () => ({ usePathname: () => "/facts", useRouter: () => ({ push: jest.fn() }), useParams: () => ({ id: "m1" }) }));

const rejected = {
  id: "f9", kind: "add_entity", source: "Acme", type: "Organisation", target: null, attributes: {}, twins: [], quote: null, in_text: true, line: null,
  document_id: "d1", document_title: "Board deck", created_at: "2026-07-01T09:00:00Z",
  reason: "Not a real company", decided_by: "Sam Roy", decided_at: "2026-07-02T09:00:00Z",
};

function open(page: React.ReactNode, answers: Record<string, [number, unknown]> = {}) {
  const server = serve({});
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const found = answers[`${init?.method ?? "GET"} ${String(input).split("?")[0]}`];
    return found ? ({ ok: found[0] < 400, status: found[0], statusText: "", json: async () => found[1] } as Response) : ordinary(input, init);
  });
  render(<SessionGate>{page}</SessionGate>);
  return server as jest.Mock;
}
const posts = (server: jest.Mock) => server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, init.body && JSON.parse(init.body)]);

it("sends the reason typed for a rejection", async () => {
  const server = open(<FactsPage />, { "POST /api/facts/f1/reject": [204, null] });
  fireEvent.click(await screen.findByRole("button", { name: "Reject: Pat Lee" }));
  fireEvent.change(screen.getByLabelText("Why? (optional)"), { target: { value: " Wrong person " } });
  fireEvent.click(screen.getByRole("button", { name: "Yes, reject: Pat Lee" }));
  await waitFor(() => expect(posts(server)).toEqual([["/api/facts/f1/reject", { reason: "Wrong person" }]]));
});

it("approves only the facts somebody ticked, and says at each why it could not be", async () => {
  const server = open(<FactsPage />, {
    "POST /api/facts/approve": [200, { approved: ["f1"], left: [{ id: "f2", why: "Approve both names first." }] }],
  });
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Select several" }));
  const all = () => screen.getAllByRole<HTMLInputElement>("checkbox").map((c) => c.checked);
  expect(all()).toEqual([false, false]); // nothing is ticked for them
  expect(screen.getByRole("button", { name: "Approve 0 facts" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Select all shown" }));
  expect(all()).toEqual([false, true]); // the first is a name that is not in the document
  expect(screen.getByText(/leaves out 1 that needs a look/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select: Pat Lee" }));
  fireEvent.click(screen.getByRole("button", { name: "Approve 2 facts" }));
  expect(await screen.findByText("Not approved. Approve both names first.")).toBeInTheDocument();
  expect(screen.getByText(/^1 approved, 1 could not be: Pat Lee .+ Plan B\.$/)).toBeInTheDocument();
  expect(posts(server).map(([url, body]) => [url, [...body.fact_ids].sort()])).toEqual([["/api/facts/approve", ["f1", "f2"]]]);
  // Read again, so that what somebody else decided meanwhile is gone. What still waits stays ticked.
  expect(all()).toEqual([false, true]);
  expect(server.mock.calls.filter(([url]) => url === "/api/facts")).toHaveLength(2);
});

it("lists what was rejected only when opened, with who and why, and puts one back", async () => {
  const server = open(<FactsPage />, {
    "GET /api/facts/rejected": [200, { facts: [rejected], total: 1, withheld: 3 }],
    "POST /api/facts/f9/return": [204, null],
  });
  const summary = await screen.findByText("Rejected");
  expect(server.mock.calls.some(([url]) => url === "/api/facts/rejected")).toBe(false);
  const details = summary.closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(await screen.findByText("Rejected by Sam Roy. Why: Not a real company")).toBeInTheDocument();
  expect(within(details).getByText("3 above your clearance")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Put back for review: Acme" }));
  expect(await screen.findByText("Back in the queue: Acme.")).toBeInTheDocument();
  expect(posts(server)).toEqual([["/api/facts/f9/return", undefined]]);
});

it("shows a rejection in the open list of rejected facts at once, also after that list could not be read", async () => {
  const answers: Record<string, [number, unknown]> = { "GET /api/facts/rejected": [500, {}], "POST /api/facts/f1/reject": [204, null] };
  open(<FactsPage />, answers);
  const details = (await screen.findByText("Rejected")).closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(await within(details).findByText(/could not be loaded/i)).toBeInTheDocument();
  answers["GET /api/facts/rejected"] = [200, { facts: [rejected], total: 1, withheld: 0 }];
  fireEvent.click(screen.getByRole("button", { name: "Reject: Pat Lee" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, reject: Pat Lee" }));
  expect(await within(details).findByText("Rejected by Sam Roy. Why: Not a real company")).toBeInTheDocument();
});

it("lists this meeting's resolutions and links each decision to its own page", async () => {
  const resolution = (id: string, decision_id: string, title: string) => ({ id, decision_id, title, status: "adopted", votes: [] });
  const server = open(<MeetingViewPage />, { "GET /api/resolutions": [200, [resolution("r1", "x1", "Resolved to adopt")]] });
  const list = within(await screen.findByRole("region", { name: "Resolutions" }));
  expect(await list.findByRole("link", { name: "Resolved to adopt" })).toHaveAttribute("href", "/resolutions#r1");
  expect(list.getByText("Adopted")).toBeInTheDocument();
  expect(server.mock.calls.map(([url]) => url)).toContain("/api/resolutions?meeting_id=m1");
  expect(screen.getByRole("link", { name: "Adopt the plan" })).toHaveAttribute("href", "/decisions/x1");
});
