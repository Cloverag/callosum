import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { forgetDrafts } from "../src/lib/kept";
import MinutesPage from "../src/app/minutes/page";

/** Minutes drafted from the records (P7): a person's words are never replaced unasked, and nothing is saved by drafting. */

jest.mock("next/navigation", () => ({ usePathname: () => "/minutes", useRouter: () => ({ push: jest.fn() }) }));

beforeEach(forgetDrafts);

const meeting = { id: "m1", title: "Q3 board", status: "completed", scheduled_start: "2026-07-01T09:00:00Z", scheduled_end: "2026-07-01T10:00:00Z", version: 1 };
const final = { id: "n1", meeting_id: "m1", body: "The board met.", status: "final", version: 4, version_no: 1, superseded_by_id: null, correction_reason: null, finalised_at: "2026-07-02T09:00:00Z", created_at: "2026-07-01T09:00:00Z" };

function open(minutes: object[], drafted: [number, unknown] = [200, { body: "Q3 board\n\nNo decisions are recorded.", left_out: 2 }]) {
  const server = serve({});
  const ordinary = server.getMockImplementation()!;
  const answers: Record<string, [number, unknown]> = {
    "GET /api/meetings": [200, [meeting]], "GET /api/minutes": [200, minutes], "GET /api/minutes/draft": drafted,
    "POST /api/minutes": [201, {}], "POST /api/minutes/n1/supersede": [201, {}],
  };
  server.mockImplementation(async (input, init) => {
    const found = answers[`${init?.method ?? "GET"} ${String(input).split("?")[0]}`];
    return found ? ({ ok: found[0] < 400, status: found[0], statusText: "", json: async () => found[1] } as Response) : ordinary(input, init);
  });
  render(<MinutesPage />);
  return server as jest.Mock;
}
const posts = (server: jest.Mock) => server.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, JSON.parse(init.body)]);
const drafts = (server: jest.Mock) => server.mock.calls.filter(([url]) => String(url).startsWith("/api/minutes/draft")).length;

async function write() {
  fireEvent.click(await screen.findByRole("button", { name: "Write minutes" }));
  return within(await screen.findByRole("dialog"));
}

it("fills the empty field from the records, says what to check and what was left out, and saves nothing by itself", async () => {
  const server = open([]);
  const dialog = await write();
  expect(dialog.getByRole("button", { name: "Draft from the meeting's records" })).toBeDisabled(); // no meeting yet
  fireEvent.change(dialog.getByLabelText("Meeting"), { target: { value: "m1" } });
  fireEvent.click(dialog.getByRole("button", { name: "Draft from the meeting's records" }));
  await waitFor(() => expect(dialog.getByLabelText("Minutes")).toHaveValue("Q3 board\n\nNo decisions are recorded."));
  expect(dialog.getByText("Drafted from the meeting's records (Q3 board). Check it before you save. 2 restricted records were left out, because everyone here can read minutes.")).toBeInTheDocument();
  expect(server.mock.calls.map(([url]) => url)).toContain("/api/minutes/draft?meeting_id=m1");
  expect(posts(server)).toEqual([]);
});

it("asks before replacing what was typed", async () => {
  const server = open([], [200, { body: "From the records.", left_out: 0 }]);
  const dialog = await write();
  fireEvent.change(dialog.getByLabelText("Meeting"), { target: { value: "m1" } });
  fireEvent.change(dialog.getByLabelText("Minutes"), { target: { value: "My own words." } });
  fireEvent.click(dialog.getByRole("button", { name: "Draft from the meeting's records" }));
  expect(dialog.getByRole("button", { name: "Keep my text" })).toHaveFocus();
  fireEvent.click(dialog.getByRole("button", { name: "Keep my text" }));
  expect(dialog.getByLabelText("Minutes")).toHaveValue("My own words.");
  expect(drafts(server)).toBe(0);
  fireEvent.click(dialog.getByRole("button", { name: "Draft from the meeting's records" }));
  fireEvent.click(dialog.getByRole("button", { name: "Replace it" }));
  await waitFor(() => expect(dialog.getByLabelText("Minutes")).toHaveValue("From the records."));
  expect(dialog.queryByText(/left out/)).toBeNull();
});

it("keeps the typed text when no draft can be made", async () => {
  open([], [409, { error: { code: "conflict", detail: "Minutes cannot be written yet." } }]);
  const dialog = await write();
  fireEvent.change(dialog.getByLabelText("Meeting"), { target: { value: "m1" } });
  fireEvent.click(dialog.getByRole("button", { name: "Draft from the meeting's records" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("No draft was made. Minutes cannot be written yet.");
  expect(dialog.getByLabelText("Minutes")).toHaveValue("");
});

it.each([["", undefined], ["A name was wrong", "A name was wrong"]])("sends a correction with the reason %j", async (typed, sent) => {
  const server = open([final]);
  fireEvent.click(await screen.findByRole("button", { name: "Correct" }));
  const dialog = within(await screen.findByRole("dialog"));
  const save = dialog.getByRole("button", { name: "Save" });
  fireEvent.change(dialog.getByLabelText("Why are you correcting it? (optional)"), { target: { value: typed } });
  expect(save).toBeDisabled(); // a reason alone corrects nothing
  fireEvent.change(dialog.getByLabelText("Minutes"), { target: { value: "The board met twice." } });
  fireEvent.click(save);
  await waitFor(() => expect(posts(server)).toEqual([["/api/minutes/n1/supersede", { new_body: "The board met twice.", expected_version: 4, ...(sent && { reason: sent }) }]]));
});

it("shows why a version was corrected", async () => {
  open([{ ...final, id: "n2", version_no: 2, correction_reason: "A name was wrong" }]);
  expect(await screen.findByText("Corrected because: A name was wrong")).toBeInTheDocument();
});
