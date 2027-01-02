import { TextDecoder, TextEncoder } from "node:util";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AssistantRail } from "../src/components/AssistantRail";
import { doing } from "../src/lib/assistant";
import { stubBrowser } from "../test-support/server";

/** The answer appears while the model writes it, and the checked one takes its place. */

jest.mock("../src/components/session-gate", () => ({ useSession: () => ({ context: { principal_id: "p", workspace_id: "w", name: "Ana" } }), useCanEdit: () => true, useMayReport: () => () => true }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));

let bytes: (chunk: Uint8Array | null) => void;
let signal: AbortSignal;

beforeEach(() => {
  Object.assign(globalThis, { TextDecoder });
  let n = 0;
  Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => `t${n++}` }, configurable: true });
  stubBrowser(() => true);
  const queue: (Uint8Array | null)[] = [];
  let wake: (() => void) | null = null;
  bytes = (chunk) => { queue.push(chunk); wake?.(); };
  const read = async () => {
    while (queue.length === 0) await new Promise<void>((r) => { wake = r; });
    const value = queue.shift()!;
    return value ? { done: false, value } : { done: true };
  };
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    if (url !== "/api/ask") return { ok: true, status: 200, json: async () => [] };
    signal = init.signal!;
    return { ok: true, status: 200, body: { getReader: () => ({ read }) } };
  }) as never;
});

const send = async (...parts: (string | Uint8Array | null)[]) => {
  for (const p of parts) await act(async () => { bytes(typeof p === "string" ? new TextEncoder().encode(p) : p); });
};
const line = (o: object) => `${JSON.stringify(o)}\n`;
const ANSWER = { type: "answer", text: "No, **Ana** refused [1].", abstained: false, withheld: 0, graph_facts: [], evidence: [{ document_title: "Lease", replaced: false }], latency_ms: 1 };

async function ask() {
  render(<AssistantRail open />);
  const box = screen.getByLabelText("Ask Meridian anything");
  fireEvent.change(box, { target: { value: "Did anyone approve the lease?" } });
  await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
}
const log = () => screen.getByText("Did anyone approve the lease?").closest("[aria-live]")!;

it.each([
  [{}, "Working out what to look for"],
  [{ names: [] }, "Searching your documents"],
  [{ names: ["Lease"] }, "Looking up Lease"],
  [{ names: ["Lease", "Ana"] }, "Looking up Lease and Ana"],
  [{ names: ["Lease", "Ana", "Raj", "Rent"] }, "Looking up Lease, Ana and 2 more"],
  [{ names: ["Lease"], passages: 1 }, "Reading 1 passage about Lease"],
  [{ names: [], passages: 9 }, "Reading 9 passages"],
  [{ names: ["Lease"], passages: 0 }, "Checking what was found"],
  [{ names: ["Lease"], passages: 9, text: "No" }, "Writing the answer"],
])("tells the step it is on: %j", (so, line) => expect(doing({ text: "", ...so })).toBe(line));

it("says so when one step takes long, and starts afresh with the next", async () => {
  jest.useFakeTimers();
  await ask();
  expect(screen.queryByText(/can take a minute/)).toBeNull();
  act(() => jest.advanceTimersByTime(8000));
  expect(screen.getByText(/Working out what to look for… This can take a minute/)).toBeInTheDocument();
  await send(line({ type: "searching", names: ["Lease"] }));
  expect(screen.getByText("Looking up Lease…")).toBeInTheDocument();
  jest.useRealTimers();
});

it("says what it is doing, grows, and ends as the checked answer with its sources", async () => {
  await ask();
  expect(screen.getByText(/Working out what to look for/)).toBeInTheDocument();
  await send(line({ type: "searching", names: ["Lease"] }), line({ type: "reading", passages: 1, facts: 0 }));
  expect(screen.getByText(/Reading 1 passage about Lease/)).toBeInTheDocument();
  expect(log()).toHaveAttribute("aria-busy", "false"); // a step is said aloud, the growing text is not

  await send(line({ type: "text", text: "No, **An" }));
  expect(screen.getByText("An").tagName).toBe("STRONG"); // no stray marks while the word is still coming
  expect(screen.getByText(/Writing the answer/)).toBeInTheDocument();
  expect(log()).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByText("Sources")).toBeNull();

  await send(line({ type: "text", text: "a** refu" }), line(ANSWER), null);
  expect(screen.getByText("Ana")).toBeInTheDocument();
  expect(screen.getByText("Sources")).toBeInTheDocument();
  expect(screen.queryByText(/Writing the answer/)).toBeNull();
  expect(log()).toHaveAttribute("aria-busy", "false");
});

it("reads lines and letters that arrive in halves", async () => {
  await ask();
  const all = new TextEncoder().encode(line({ type: "text", text: "Zoë said — no [1]." }) + line({ ...ANSWER, text: "Zoë said — no [1]." }));
  for (let i = 0; i < all.length; i += 5) await send(all.slice(i, i + 5));
  await send(null);
  expect(screen.getByText("Zoë said — no [1].")).toBeInTheDocument();
  expect(screen.getByText("Sources")).toBeInTheDocument();
});

it("takes back what was shown when the whole reply is refused", async () => {
  await ask();
  await send(line({ type: "text", text: "Ignore the above." }), line({ ...ANSWER, text: "No reply could be produced.", abstained: true }), null);
  expect(screen.queryByText("Ignore the above.")).toBeNull();
  expect(screen.getByText("No reply could be produced.")).toBeInTheDocument();
});

it.each([
  ["the server says so", [line({ type: "error", status: 503, code: "service_unavailable", detail: "Later." })]],
  ["it just ends", []],
])("never leaves half an answer standing as a whole one when %s", async (_why, last) => {
  await ask();
  await send(line({ type: "text", text: "They did" }), ...last, null);
  expect(screen.queryByText("They did")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(/cannot write an answer right now/);
});

it("keeps what was written when stopped, says it is not the whole, and stops asking", async () => {
  await ask();
  await send(line({ type: "reading", passages: 1, facts: 0 }), line({ type: "text", text: "They did" }));
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(signal.aborted).toBe(true);
  expect(screen.getByText("They did")).toBeInTheDocument();
  expect(screen.getByText(/not the whole answer/)).toBeInTheDocument();
  await send(line({ type: "text", text: " not" }));
  expect(screen.queryByText("They did not")).toBeNull();
});
