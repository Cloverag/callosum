import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SessionGate } from "../src/components/session-gate";
import FactsPage from "../src/app/facts/page";
import { Facts } from "../src/components/assistant/views";
import { SESSION, serve } from "../test-support/server";

/** One name, two types: a person says which it is (ROADMAP P8.5, 29). */

jest.mock("next/navigation", () => ({ usePathname: () => "/facts", useRouter: () => ({ push: jest.fn() }) }));

const name = (id: string, type: string, twins: object[]) => ({
  id, kind: "add_entity", source: "Kestrel", type, target: null, attributes: {}, twins, quote: null, in_text: true, line: null,
  document_id: "d1", document_title: "Board deck", replaced: false, created_at: "2026-07-01T09:00:00Z",
});
const waits = (type: string, ...waiting: string[]) => ({ type, waiting, approved: false });
/** `k9` stands further down than the first page reaches. */
const QUEUE = { total: 3, withheld: 0, by_document: { d1: 3 }, facts: [name("k1", "Decision", [waits("Topic", "k2", "k9")]), name("k2", "Topic", [waits("Decision", "k1")])] };

function open(page: React.ReactNode, over: Record<string, [number, unknown]> = {}, session: object = {}) {
  const server = serve();
  const ordinary = server.getMockImplementation()!;
  const answers: Record<string, [number, unknown]> = {
    "GET /auth/context": [200, { ...SESSION, ...session }], "GET /api/facts": [200, QUEUE],
    "POST /api/facts/k2/reject": [204, null], "POST /api/facts/k9/reject": [204, null], ...over,
  };
  server.mockImplementation(async (url, init) => {
    const own = answers[`${init?.method ?? "GET"} ${String(url).split("?")[0]}`];
    return own ? ({ ok: own[0] < 400, status: own[0], statusText: "", json: async () => own[1] }) as Response : ordinary(url, init);
  });
  render(<SessionGate>{page}</SessionGate>);
  return server as jest.Mock;
}
const posts = (server: jest.Mock) => server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, init.body && JSON.parse(init.body)]);
const OTHERS = ["k2", "k9"].map((id) => [`/api/facts/${id}/reject`, { reason: "Kept as Decision" }]);

it("turns down the other type, wherever it waits, and approves nothing by itself", async () => {
  const server = open(<FactsPage />);
  expect(await screen.findByText("3 waiting, showing the first 2")).toBeInTheDocument();
  expect(screen.getByText(/This name waits as Decision and Topic\./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Keep only Decision: Kestrel" }));
  await waitFor(() => expect(posts(server)).toEqual(OTHERS));
  expect(await screen.findByText("1 waiting")).toBeInTheDocument();
  expect(screen.queryByRole("note")).toBeNull();
  expect(within(document.getElementById("fact-k2")!).getByText("Rejected")).toBeInTheDocument(); // in its place
  expect(screen.getByRole("button", { name: "Approve: Kestrel" })).toBeInTheDocument();
});

it("leaves such a name out of Select all", async () => {
  open(<FactsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Select several" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all shown" }));
  expect(screen.getByText("0 selected")).toBeInTheDocument();
  expect(screen.getByText(/leaves out 2 that need a look/)).toBeInTheDocument();
});

it("takes what it turned down out of the ticked ones", async () => {
  open(<FactsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Select several" }));
  for (const box of screen.getAllByRole("checkbox", { name: "Select: Kestrel" })) fireEvent.click(box);
  expect(screen.getByText("2 selected")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Keep only Decision: Kestrel" }));
  expect(await screen.findByText("1 selected")).toBeInTheDocument();
});

it("says when the memory already has the name, and then offers to keep nothing", async () => {
  open(<FactsPage />, { "GET /api/facts": [200, { ...QUEUE, total: 1, facts: [name("k1", "Decision", [{ type: "Topic", waiting: [], approved: true }])] }] });
  expect(await screen.findByText(/already in the memory as Topic\./)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Keep only/ })).toBeNull();
});

it("reads the list again when one of them could not be turned down", async () => {
  const server = open(<FactsPage />, { "POST /api/facts/k9/reject": [409, { error: { code: "conflict", detail: "Somebody already decided this one." } }] });
  fireEvent.click(await screen.findByRole("button", { name: "Keep only Decision: Kestrel" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Somebody already decided this one.");
  expect(server.mock.calls.filter(([url]) => url === "/api/facts")).toHaveLength(2);
});

it("asks in the assistant too", async () => {
  const server = open(<Facts />);
  fireEvent.click(await screen.findByRole("button", { name: "Keep only Decision: Kestrel" }));
  await waitFor(() => expect(posts(server)).toEqual(OTHERS));
});

it("shows a reader who may not decide no button", async () => {
  open(<FactsPage />, {}, { role: "director", can_edit: false });
  expect(await screen.findByText(/This name waits as Decision and Topic\./)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Keep only/ })).toBeNull();
});
