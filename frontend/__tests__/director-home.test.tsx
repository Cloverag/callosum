import { render, screen, waitFor } from "@testing-library/react";
import { SESSION, serve, stubBrowser } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import DashboardPage from "../src/app/dashboard/page";
import PreparePage from "../src/app/prepare/page";
import { sourcesOf, citedIn, type AssistantAnswer } from "../src/lib/assistant";

/** What a director meets, found by walking through the product as one on 2027-01-02. */

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: jest.fn() }) }));
beforeAll(() => stubBrowser());

const T = "2026-07-01T09:00:00Z";
const seat = (principal_id: string | null, voting = "voting") => ({ id: "b7", full_name: "Tom Ray", role: "director", voting, principal_id, active: true, version: 1, organization: null, contact_email: null });
const decision = (id: string, title: string, stances: object[] = []) => ({ id, title, meeting_id: "m1", status: "proposed", stances, superseded_by_id: null, created_at: T, updated_at: T, sensitivity: 0, withheld_stances: 0, version: 1 });
const resolution = (id: string, title: string, votes: object[] = []) => ({ id, title, decision_id: "x8", status: "draft", votes, superseded_by_id: null, version: 1, body: "", created_at: T, updated_at: T });
const took = { board_member_id: "b7" };

const pack = (id: string, status: string, superseded_by_id: string | null = null) => ({ id, meeting_id: "m1", title: "Q3 pack", status, superseded_by_id, version_no: id === "p3" ? 2 : 1, version: 1, items: [], withheld_items: 0, created_at: T, updated_at: T, published_at: status === "published" ? T : null });

/** `over`: what the server answers instead. Null is a failure. */
function home(mySeat: object | null, page = <DashboardPage />, over: Record<string, unknown> = {}) {
  const server = serve();
  const ordinary = server.getMockImplementation()!;
  const mine: Record<string, unknown> = {
    "/auth/context": { ...SESSION, role: "director", can_edit: false },
    "/api/board-members": mySeat ? [mySeat] : [],
    "/api/decisions/page": { items: [decision("x8", "Open in Leeds"), decision("x9", "Hire a CFO", [took])], total: 2, next: null },
    "/api/decisions": [decision("x7", "Settled, with a vote still open"), decision("x8", "Open in Leeds"), decision("x9", "Hire a CFO", [took])],
    "/api/resolutions": [{ ...resolution("r8", "Resolved to open in Leeds"), decision_id: "x7" }, resolution("r9", "Already voted", [took])],
    ...over,
  };
  server.mockImplementation(async (url, init) => {
    const path = String(url).split("?")[0];
    if (mine[path] === null) return { ok: false, status: 500, statusText: "", json: async () => ({}) } as Response;
    return path in mine ? ({ ok: true, status: 200, statusText: "", json: async () => mine[path] }) as Response : ordinary(url, init);
  });
  render(<SessionGate>{page}</SessionGate>);
}

it("puts the votes and decisions that wait for them first, and no founder's chores", async () => {
  home(seat(SESSION.principal_id));
  expect(await screen.findByRole("link", { name: /Vote on resolutions.*Resolved to open in Leeds.*1$/ })).toHaveAttribute("href", "/resolutions#r8");
  expect(screen.getByRole("link", { name: /Say where you stand.*Open in Leeds.*1$/ })).toHaveAttribute("href", "/decisions/x8");
  for (const chore of ["Chase overdue commitments", "Record outcomes", "Settle duplicate names"]) expect(screen.queryByText(chore)).not.toBeInTheDocument();
  expect(screen.queryByText(/not connected to a seat/)).not.toBeInTheDocument();
});

it("asks a member without a vote for no vote", async () => {
  home(seat(SESSION.principal_id, "non_voting"));
  await screen.findByRole("link", { name: /Say where you stand/ });
  expect(screen.queryByText("Vote on resolutions")).not.toBeInTheDocument();
});

it("says why there is nothing to press when no seat is theirs", async () => {
  home(seat(null));
  expect(await screen.findByText(/not connected to a seat on the board/)).toBeInTheDocument();
  expect(screen.queryByText("Say where you stand")).not.toBeInTheDocument();
});

it("opens the published pack from the top of Prepare", async () => {
  home(seat(SESSION.principal_id), <PreparePage />);
  await waitFor(() => expect(screen.getByRole("link", { name: "Read the board pack" })).toHaveAttribute("href", "/packs#p2"));
});

it("names only the sources that a reply cites", () => {
  const answer = (text: string) => ({ text, evidence: [{ document_id: "a", document_title: "Confidential plan", replaced: false }, { document_id: "b", document_title: "Minutes", replaced: true }] }) as AssistantAnswer;
  expect(sourcesOf(answer("Yes [2].")).map((s) => s.title)).toEqual(["Minutes"]);
  expect(sourcesOf(answer("The documents do not say."))).toEqual([]);
  expect(citedIn(answer("It is [7]."))).toEqual(new Set());
});

it("still opens the published pack while a newer version is being written", async () => {
  home(seat(SESSION.principal_id), <PreparePage />, { "/api/packs": [pack("p3", "draft"), pack("p2", "published", "p3")] });
  await waitFor(() => expect(screen.getByRole("link", { name: "Read the board pack" })).toHaveAttribute("href", "/packs#p2"));
});

it.each(["/api/resolutions", "/api/board-members"])("does not say all clear when %s could not be read", async (path) => {
  home(seat(SESSION.principal_id), undefined, { [path]: null });
  expect(await screen.findByRole("link", { name: /Vote on resolutions.*—$/ })).toBeInTheDocument();
  expect(screen.queryByText("All clear")).not.toBeInTheDocument();
});
