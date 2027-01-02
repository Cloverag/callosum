/** Lists in pages (T11): nothing further down is silently missing, and a short list asks for nothing more. */
import { act, configure, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import { SessionGate } from "../src/components/session-gate";
import { forgetReads } from "../src/lib/http";
import { readPages, usePaged } from "../src/lib/paged";
import { SESSION } from "../test-support/server";

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions", useRouter: () => ({ push: jest.fn() }) }));
// Fifty records take a busy machine more than the usual second to draw.
configure({ asyncUtilTimeout: 5000 });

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
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  await waitFor(() => expect(screen.getByText("Showing 52 of 52")).toHaveFocus());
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

describe("a page that changes while more is on its way", () => {
  type Row = { id: string; version: number };
  /** A server whose answers wait until they are let go, each with what was true when it was asked. */
  function server(count: number) {
    const rows: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, version: 1 }));
    const waiting: ((ok?: boolean) => void)[] = [];
    const read = (_filter: string, limit: number, after?: string) => {
      const from = Number(after ?? 0);
      const answer = { items: rows.slice(from, from + limit).map((r) => ({ ...r })), total: rows.length, next: from + limit < rows.length ? String(from + limit) : null };
      return new Promise<typeof answer>((resolve, reject) => waiting.push((ok = true) => (ok ? resolve(answer) : reject(new Error("no")))));
    };
    return { rows, read, letGo: (i: number, ok = true) => act(async () => waiting.splice(i, 1)[0](ok)) };
  }
  async function open(count = 120) {
    const s = server(count);
    const { result } = renderHook(() => usePaged(s.read));
    act(() => void result.current.load());
    await s.letGo(0);
    return { ...s, list: () => result.current };
  }

  it("keeps what was just saved", async () => {
    const { rows, letGo, list } = await open();
    rows[0].version = 2;
    act(() => void list().load()); // the reload after a save
    act(() => void list().more());
    await letGo(0);
    await letGo(0);
    expect(list().page?.items).toHaveLength(100);
    expect(list().page?.items[0].version).toBe(2);
    expect(list().busy).toBe(false);
  });

  it("keeps a record added at the top, even by an answer older than it", async () => {
    const { rows, letGo, list } = await open();
    act(() => void list().more());
    rows.unshift({ id: "new", version: 1 });
    act(() => list().change((p) => ({ ...p, items: [rows[0], ...p.items], total: p.total + 1 })));
    await letGo(1);
    await letGo(0); // the older answer, last
    expect(list().page?.items[0].id).toBe("new");
    expect(list().page?.items).toHaveLength(100);
  });

  it("is as long as it was when the reader comes back to it, and not on a new visit", async () => {
    const visit = (key: string) => void ((window as { navigation?: unknown }).navigation = { currentEntry: { key } });
    visit("first");
    const { read, letGo, list } = await open();
    act(() => void list().more());
    await letGo(0);
    const again = async (key: string) => {
      visit(key);
      const { result } = renderHook(() => usePaged(read));
      act(() => void result.current.load());
      await letGo(0);
      return result.current.page?.items.length;
    };
    expect(await again("second")).toBe(50);
    expect(await again("first")).toBe(100);
    delete (window as { navigation?: unknown }).navigation;
  });

  it("says that more could not be read, and stops saying it once a read works", async () => {
    const { letGo, list } = await open();
    act(() => void list().more());
    await letGo(0, false);
    expect(list().moreError).not.toBeNull();
    expect(list().page?.items).toHaveLength(50);
    act(() => void list().load());
    await letGo(0);
    expect(list().moreError).toBeNull();
    expect(list().page?.items).toHaveLength(50);
  });
});

it("shows a commitment just added, when its date puts it further down", async () => {
  const row = (n: number) => ({
    id: id(n), decision_id: id(1), resolution_id: null, owner_board_member_id: null, title: `Work ${n}`, detail: null, status: "open",
    due_date: null, version: 1, sensitivity: 0, updates: [], deliveries: [], created_at: T, updated_at: T, completed_at: null,
  });
  const all = Array.from({ length: 50 }, (_, i) => row(i + 1));
  serve(SHORT);
  const ordinary = global.fetch;
  global.fetch = jest.fn(async (input, init) => {
    const path = new URL(String(input), "http://x").pathname;
    const body = init?.method === "POST" ? (all.push(row(51)), row(51))
      : path === "/api/commitments/page" ? { items: all.slice(0, 50), total: all.length, counts: { open: all.length }, overdue: 0, next: all.length > 50 ? "50" : null }
      : path === `/api/commitments/${id(51)}` ? row(51)
      : path === "/api/board-members" ? [{ id: "b1", full_name: "Pat Lee", role: "director", active: true }] : null;
    return body ? ({ ok: true, status: 200, json: async () => body } as Response) : ordinary(input, init);
  }) as typeof fetch;
  render(<SessionGate><CommitmentsPage /></SessionGate>);
  await screen.findByRole("heading", { name: "Work 1" });
  fireEvent.click(screen.getByRole("button", { name: "Add commitment" }));
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByLabelText(/What will be done/), { target: { value: "Work 51" } });
  fireEvent.change(form.getByLabelText(/Owner/), { target: { value: "b1" } });
  fireEvent.change(form.getByLabelText(/decision/i), { target: { value: id(1) } });
  fireEvent.click(form.getByRole("button", { name: "Add commitment" }));
  expect(await screen.findByRole("heading", { name: "Work 51" })).toBeInTheDocument();
});

it("reads what is on screen when a save or a timer still holds the reader of a filter that was left", async () => {
  const read = jest.fn(async (filter: string) => ({ items: [{ id: filter }], total: 1, next: null }));
  const { result, rerender } = renderHook(({ filter }) => usePaged(read, filter, true), { initialProps: { filter: "old" } });
  const { load } = result.current;
  await act(async () => void (await load()));
  rerender({ filter: "new" });
  await act(async () => void (await result.current.load()));
  await act(async () => void (await load()));
  expect(read.mock.calls.map(([filter]) => filter)).toEqual(["old", "new", "new"]);
  expect(result.current.page?.items).toEqual([{ id: "new" }]);
});
