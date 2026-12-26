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

it("asks once for what is on its way, and again once it has arrived", async () => {
  const both = Promise.all([apiGet("/graph"), apiGet("/graph")]);
  expect(reads()).toBe(1);
  answer[0]("v1");
  expect(await both).toEqual(["v1", "v1"]);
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

it("keeps two questions apart", () => {
  void apiGet("/packs", { meeting_id: "a" });
  void apiGet("/packs", { meeting_id: "b" });
  expect(reads()).toBe(2);
});
