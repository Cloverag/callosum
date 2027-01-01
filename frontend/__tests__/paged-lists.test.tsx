/** Lists in pages (T11): nothing further down is silently missing, and a short list asks for nothing more. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import { SessionGate } from "../src/components/session-gate";
import { forgetReads } from "../src/lib/http";
import { readPages } from "../src/lib/paged";
import { SESSION } from "../test-support/server";

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions", useRouter: () => ({ push: jest.fn() }) }));

const T = "2026-07-01T09:00:00Z";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const decision = (n: number, status: string) => ({
  id: id(n), meeting_id: "m1", agenda_item_id: null, title: `Decision ${n}`, rationale: null, status, superseded_by_id: null,
  sensitivity: 0, withheld_stances: 0, stances: [], version: 1, created_at: T, updated_at: T,
});
// 52 do not fit in a page of 50. The first is replaced by the last, which is on the second one.
const LONG = [
  { ...decision(1, "approved"), superseded_by_id: id(52) },
  ...Array.from({ length: 50 }, (_, i) => decision(i + 2, "approved")),
  decision(52, "rejected"),
];
const SHORT = [LONG[0], LONG[1], LONG[51]];

let asked: string[] = [];
function serve(ALL = LONG) {
  asked = [];
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://x");
    asked.push(url.pathname + url.search);
    const wanted = url.searchParams.getAll("status");
    const matching = ALL.filter((d) => wanted.length === 0 || wanted.includes(d.status));
    const from = Number(url.searchParams.get("after") ?? 0);
    const size = Number(url.searchParams.get("limit"));
    const body = url.pathname === "/auth/context" ? SESSION
      : url.pathname === "/api/decisions/page" ? {
          items: matching.slice(from, from + size), total: matching.length,
          counts: { approved: ALL.length - 1, rejected: 1 }, next: from + size < matching.length ? String(from + size) : null,
        }
      : url.pathname === "/api/decisions" ? ALL
      : url.pathname.startsWith("/api/decisions/") ? ALL.find((d) => url.pathname.endsWith(d.id))
      : url.pathname === "/api/meetings" ? [{ id: "m1", title: "Q3 board", status: "completed", scheduled_start: T }]
      : url.pathname === "/api/graph" ? { documents: [], entities: [], relationships: [], total_entities: 0, total_relationships: 0, withheld_entities: 0, withheld_relationships: 0, truncated: false }
      : [];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, statusText: "", json: async () => body } as Response;
  }) as typeof fetch;
  forgetReads();
}
const pages = () => asked.filter((u) => u.startsWith("/api/decisions/page"));
const show = () => render(<SessionGate><DecisionsPage /></SessionGate>);
const title = (n: number) => screen.queryByRole("heading", { name: `Decision ${n}` });
beforeEach(() => window.history.replaceState(null, "", "/decisions"));

it("says how much is shown, brings the rest on request, and names a record that is not loaded", async () => {
  serve();
  show();
  expect(await screen.findByText("Showing 50 of 52")).toBeInTheDocument();
  // The replacement is on the second page, and its name is still on the first.
  expect(await screen.findByRole("link", { name: /“Decision 52”/ })).toBeInTheDocument();
  expect(title(52)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(title(52)).toBeInTheDocument());
  expect(screen.getAllByRole("heading", { name: /^Decision \d+$/ })).toHaveLength(52);
  expect(screen.queryByText(/^Showing /)).toBeNull();
});

it("has the server filter a list that is not all loaded", async () => {
  serve();
  show();
  await screen.findByText("Showing 50 of 52");
  fireEvent.click(screen.getByRole("button", { name: /Not passed/ }));
  await waitFor(() => expect(title(52)).toBeInTheDocument());
  expect(title(1)).toBeNull();
  expect(pages().at(-1)).toContain("status=rejected");
});

it("filters a short list itself, and asks for nothing more", async () => {
  serve(SHORT);
  show();
  await waitFor(() => expect(title(52)).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: /Not passed/ }));
  expect(title(1)).toBeNull();
  expect(title(52)).toBeInTheDocument();
  expect(pages()).toHaveLength(1);
  expect(asked.filter((u) => u.startsWith("/api/decisions?"))).toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("reads the record a link names when it is further down", async () => {
  serve();
  window.history.replaceState(null, "", `/decisions#${id(52)}`);
  show();
  await waitFor(() => expect(title(52)).toBeInTheDocument());
  expect(asked).toContain(`/api/decisions/${id(52)}`);
  await waitFor(() => expect(document.getElementById(id(52))).toHaveFocus());
});

it("sends the reader's day for what is overdue", async () => {
  serve();
  const ordinary = global.fetch;
  global.fetch = jest.fn(async (input, init) =>
    String(input).startsWith("/api/commitments/page")
      ? (asked.push(String(input)), { ok: true, status: 200, json: async () => ({ items: [], total: 0, counts: {}, overdue: 4, next: null }) } as Response)
      : ordinary(input, init)) as typeof fetch;
  render(<SessionGate><CommitmentsPage /></SessionGate>);
  expect(await screen.findByText("4 commitments are overdue.")).toBeInTheDocument();
  expect(asked.find((u) => u.startsWith("/api/commitments/page"))).toMatch(/limit=50&today=\d{4}-\d{2}-\d{2}$/);
});

it("puts pages together in order, showing once a record that moved between them", async () => {
  const page = (ids: string[], next: string | null) => ({ items: ids.map((i) => ({ id: i })), total: 4, next });
  const read = jest.fn(async (_limit: number, after?: string) => (after ? page(["b", "c", "d"], null) : page(["a", "b"], "1")));
  expect((await readPages(read, 100)).items.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
});
