import { apiGet, apiPost } from "../src/lib/http";

/** One save makes the page and every answer in the panel read again, at the same moment. */

let answer: ((body: unknown) => void)[];
const reads = () => (fetch as jest.Mock).mock.calls.filter(([, init]) => init.method === "GET").length;

beforeEach(() => {
  answer = [];
  global.fetch = jest.fn((_url, init) =>
    init.method === "GET"
      ? new Promise((done) => answer.push((body) => done({ ok: true, status: 200, json: async () => body })))
      : Promise.resolve({ ok: true, status: 204 })) as never;
});

afterEach(() => jest.useRealTimers());

it("asks once for what is on its way or has just arrived, and again a moment later", async () => {
  jest.useFakeTimers();
  const both = Promise.all([apiGet("/graph"), apiGet("/graph")]);
  expect(reads()).toBe(1);
  answer[0]("v1");
  expect(await both).toEqual(["v1", "v1"]);
  expect(await apiGet("/graph")).toBe("v1");
  expect(reads()).toBe(1);
  jest.advanceTimersByTime(300);
  const later = apiGet("/graph");
  expect(reads()).toBe(2);
  answer[1]("v2");
  expect(await later).toBe("v2");
});

it("does not hand out what was asked before a save", async () => {
  const before = apiGet("/decisions");
  await apiPost("/decisions", {});
  const after = apiGet("/decisions");
  expect(reads()).toBe(2);
  answer[1]("new");
  answer[0]("old");
  expect([await before, await after]).toEqual(["old", "new"]);
});

it("does not hand out what arrived just before a save", async () => {
  const before = apiGet("/meetings");
  answer[0]("old");
  await before;
  await apiPost("/meetings", {});
  const after = apiGet("/meetings");
  answer[1]("new");
  expect(await after).toBe("new");
});

it("asks again after a failure, however soon", async () => {
  (fetch as jest.Mock).mockResolvedValueOnce({ ok: false, status: 404, statusText: "no", json: async () => ({}) });
  await expect(apiGet("/notes")).rejects.toThrow();
  void apiGet("/notes");
  expect(reads()).toBe(2);
});

it("keeps two questions apart", () => {
  void apiGet("/packs", { meeting_id: "a" });
  void apiGet("/packs", { meeting_id: "b" });
  expect(reads()).toBe(2);
});
