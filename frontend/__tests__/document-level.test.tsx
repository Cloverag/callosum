import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SessionGate } from "../src/components/session-gate";
import DocumentPage from "../src/app/documents/[id]/page";
import { SESSION, serve, stubBrowser } from "../test-support/server";

/** Closing a document that was filed at too low a level (ROADMAP P8.5, 30). */

jest.mock("next/navigation", () => ({ useParams: () => ({ id: "d1" }), usePathname: () => "/documents/d1", useRouter: () => ({ push: jest.fn() }) }));
beforeAll(() => stubBrowser());

const RAISED = {
  raised: [{ id: "c1", changes: { sensitivity: { from: "0", to: "3" } }, reason: "It names a salary", corrected_by: "Ana", corrected_at: "2026-07-02T09:00:00Z" }],
  written_from: [{ kind: "decision", id: "x1", title: "Raise the pay" }, { kind: "commitment", id: "c9", title: "Tell payroll" }],
  withheld: 1,
};

function open(over: Record<string, [number, unknown]> = {}, role = "founder") {
  const server = serve();
  const ordinary = server.getMockImplementation()!;
  const answers: Record<string, [number, unknown]> = { "GET /auth/context": [200, { ...SESSION, role }], ...over };
  server.mockImplementation(async (url, init) => {
    const own = answers[`${init?.method ?? "GET"} ${String(url).split("?")[0]}`];
    return own ? ({ ok: own[0] < 400, status: own[0], statusText: "", json: async () => own[1] }) as Response : ordinary(url, init);
  });
  render(<SessionGate><DocumentPage /></SessionGate>);
  return server;
}

const posts = (server: jest.Mock) => server.mock.calls.filter(([, init]) => init?.method === "POST");

it("closes it only with a level and a reason, and offers no lower level", async () => {
  const server = open({ "POST /api/documents/d1/raise-level": [200, {}] });
  fireEvent.click(await screen.findByRole("button", { name: "Close to more people" }));
  const form = within(await screen.findByRole("dialog"));
  const level = form.getByLabelText("Who can still read it") as HTMLSelectElement;
  const offered = [...level.options].map((o) => o.value).filter(Boolean);
  expect(offered.length).toBeGreaterThan(0);
  expect(offered).not.toContain("0");
  expect(offered).not.toContain("4"); // not in use yet
  const save = form.getByRole("button", { name: "Close it" });
  fireEvent.change(level, { target: { value: "3" } });
  expect(save).toBeDisabled();
  fireEvent.change(form.getByLabelText("Why are you changing it?"), { target: { value: "It names a salary" } });
  fireEvent.click(save);
  await waitFor(() => expect(posts(server)).toHaveLength(1));
  expect(JSON.parse(String(posts(server)[0][1]!.body))).toEqual({ sensitivity: 3, reason: "It names a salary" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("says who closed it, why, and what was written from it", async () => {
  open({ "GET /api/documents/d1/level-history": [200, RAISED] });
  expect(await screen.findByText(/Ana closed it to more people on .* Before: everyone here can read it\. Why: It names a salary/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Raise the pay" })).toHaveAttribute("href", "/decisions/x1");
  expect(screen.getByRole("link", { name: "Tell payroll" })).toHaveAttribute("href", "/commitments#c9");
  expect(screen.getByText("And 1 above your clearance.")).toBeInTheDocument();
});

it.each(["exec", "director"])("offers it to nobody else (%s)", async (role) => {
  open({}, role);
  expect(await screen.findByRole("heading", { name: "Who can read it" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Close to more people" })).toBeNull();
});

it("does not call an unread history none", async () => {
  open({ "GET /api/documents/d1/level-history": [500, {}] });
  expect(await screen.findByText("Whether this was changed could not be loaded.")).toBeInTheDocument();
});
