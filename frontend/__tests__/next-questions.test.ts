import { readCommand } from "../src/lib/commands";
import type { Decision } from "../src/lib/decisions";
import { nextQuestions } from "../src/lib/next-questions";
import { reloadIfStale } from "../src/lib/stale-page";

const decision = (title: string, status = "approved", stances: object[] = []) => ({ id: title, title, status, rationale: null, stances }) as unknown as Decision;
const board = [decision("Adopt Usage-Based Pricing"), decision("Reject Pricing Model B", "approved", [{ stance: "OPPOSED" }])];
const later = (title: string) => (title === "Reject Pricing Model B" ? "Adopt Usage-Based Pricing" : undefined);

describe("what to ask next", () => {
  it("stays with the decision that was asked about", () => {
    expect(nextQuestions(["Why did we reject Pricing Model B?"], board, later, true)).toEqual([
      "Why did we decide “Adopt Usage-Based Pricing”?",
      "What came of “Reject Pricing Model B”?",
      "What has the board decided?",
    ]);
  });

  it("always offers three, and never what was just asked, however long the talk", () => {
    const asked: string[] = ["Hello"];
    for (let i = 0; i < 25; i++) {
      const next = nextQuestions(asked, board, later, true);
      expect(new Set(next).size).toBe(3);
      expect(next).not.toContain(asked.at(-1));
      asked.push(next[i % 3]);
    }
  });

  it("offers three on an empty record, and nothing a reader may not do", () => {
    for (const said of ["What needs me?", "Approve facts", "When is the next board meeting?", "Zebra"]) {
      const next = nextQuestions([said], [], () => undefined, false);
      expect(next).toHaveLength(3);
      expect(next.join()).not.toMatch(/Add|Prepare/);
    }
  });

  it("asks what came of a decision without the AI", () =>
    expect(readCommand("What came of “Reject Pricing Model B”?")).toEqual({ kind: "view", view: "outcome", about: "“Reject Pricing Model B”" }));
});

it("reloads a page that is older than the release, once, and no other failure", () => {
  const reload = jest.fn();
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
  reloadIfStale(new TypeError("x is undefined"), reload);
  expect(reload).not.toHaveBeenCalled();
  const old = Object.assign(new Error("Failed to load chunk /_next/a.js"), { name: "ChunkLoadError" });
  reloadIfStale(old, reload);
  reloadIfStale(old, reload);
  expect(reload).toHaveBeenCalledTimes(1);
  const blocked = () => { throw new DOMException("denied", "SecurityError"); };
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: blocked });
  reloadIfStale(old, reload); // must not crash, nor reload with no way to know when to stop
  Reflect.deleteProperty(globalThis, "sessionStorage");
  expect(reload).toHaveBeenCalledTimes(1);
});
