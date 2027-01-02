import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import NotesPage from "../src/app/notes/page";

/** The reviewer states everything a reader could act on, and nothing is filed without consent. */

jest.mock("next/navigation", () => ({ usePathname: () => "/notes", useRouter: () => ({ push: jest.fn() }) }));

const sent = (server: jest.Mock, path: string) =>
  server.mock.calls.filter(([url, init]) => String(url) === path && init?.method === "POST").map(([, init]) => JSON.parse(init.body));
const pick = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });

async function review(text: string, writes = {}, fail: string[] = []) {
  const server = serve({ writes, fail });
  render(<NotesPage />);
  const item = (await screen.findByText(text)).closest("li")!;
  fireEvent.click(within(item).getByRole("button", { name: "Review" }));
  return { server: server as jest.Mock, item };
}

it("shows each suggestion as unrecorded, beside the words it came from", async () => {
  serve();
  render(<NotesPage />);
  const item = (await screen.findByText("Launch in March")).closest("li")!;
  expect(item).toHaveTextContent("Decision, suggested by AI");
  expect(within(item).getByText("Not recorded")).toBeInTheDocument();
  // Marked, because the server found these words in the notes. The AI's own wording never is.
  expect(within(item).getByText("We agreed on March.")).toHaveClass("mark-found");
  expect(within(item).getByText("Launch in March")).not.toHaveClass("mark-found");
  expect(screen.getByText(/could not read 1 part/)).toBeInTheDocument();
  expect(screen.getByText("1 more set of notes is above your clearance.")).toBeInTheDocument();
});

it("records a decision in the reviewer's words", async () => {
  const path = "/api/notes/suggestions/g1/approve";
  const { server, item } = await review("Launch in March", {
    [`POST ${path}`]: {
      id: "g1", note_id: "k1", kind: "decision", suggested_text: "Launch in March", final_text: "Launch on 3 March",
      quote: "We agreed on March.", status: "approved", decided_by: "Pat Lee",
    },
  });
  pick("Text to record", "Launch on 3 March");
  fireEvent.click(button("Approve"));
  await waitFor(() => expect(item).toHaveTextContent("Recorded as a proposed decision"));
  expect(item).toHaveTextContent("The AI wrote: Launch in March");
  expect(sent(server, path)).toEqual([{ text: "Launch on 3 March" }]);
  await waitFor(() => expect(item).toHaveFocus());
});

it("makes the reviewer choose an action's decision, owner and date", async () => {
  const { server } = await review("Send the budget");
  expect(screen.getByLabelText("Owner")).toHaveValue("");
  expect(screen.getByText(/^The notes name Priya\./)).toBeInTheDocument();
  pick("Decision it belongs to", "x1");
  pick("Owner", "b1");
  expect(button("Approve")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("No due date"));
  fireEvent.click(button("Approve"));
  await waitFor(() => expect(sent(server, "/api/notes/suggestions/g2/approve")).toEqual([
    { text: "Send the budget", decision_id: "x1", board_member_id: "b1", due_date: null },
  ]));
});

it("does not preselect the side a person took, and offers only open decisions", async () => {
  const { server } = await review("Against March");
  expect(within(screen.getByLabelText("Decision it belongs to")).queryByText("Hire a CFO")).toBeNull();
  pick("Decision it belongs to", "x1");
  pick("Person", "b1");
  expect(screen.getByLabelText("Position")).toHaveValue("");
  expect(button("Approve")).toBeDisabled();
  pick("Position", "OPPOSED");
  fireEvent.click(button("Approve"));
  await waitFor(() => expect(sent(server, "/api/notes/suggestions/g3/approve")).toEqual([
    { text: "Against March", decision_id: "x1", board_member_id: "b1", stance: "OPPOSED" },
  ]));
});

it("says who will be able to read what is approved", async () => {
  await review("Launch in March");
  expect(screen.getByText(/^Marked Investor, like the notes/)).toBeInTheDocument();
});

it("says so when an approval was not recorded", async () => {
  const { item } = await review("Launch in March", {}, ["POST /api/notes/suggestions/g1/approve"]);
  fireEvent.click(button("Approve"));
  expect(await within(item).findByRole("alert")).toHaveTextContent(/not recorded.*The server said no/);
  expect(within(item).getByText("Not recorded")).toBeInTheDocument();
});

it("files nothing until consent is given and described", async () => {
  const server = serve() as jest.Mock;
  render(<NotesPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Add notes" }));
  const dialog = within(await screen.findByRole("dialog"));
  const type = (name: string, value: string) => fireEvent.change(dialog.getByLabelText(name), { target: { value } });
  type("Meeting", "m1");
  type("Title", "Q3 notes");
  type("Who may read them", "1");
  type("Notes or transcript", "We agreed on March.");
  const add = dialog.getByRole("button", { name: "Add notes" });
  type("How did they agree?", "Asked at the start");
  expect(add).toBeDisabled();
  fireEvent.click(dialog.getByRole("checkbox"));
  expect(add).toBeEnabled();
  type("How did they agree?", " ");
  expect(add).toBeDisabled();
  type("How did they agree?", "Asked at the start");
  fireEvent.click(add);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent(server, "/api/notes")).toEqual([{
    meeting_id: "m1", title: "Q3 notes", raw_text: "We agreed on March.", sensitivity: 1,
    consent_confirmed: true, consent_note: "Asked at the start",
  }]);
});

it("offers a read-only member no way to add, review or retry", async () => {
  const server = serve();
  const read = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const answer = await read(input, init);
    if (String(input) !== "/auth/context") return answer;
    const session = await answer.json();
    return { ...answer, json: async () => ({ ...session, can_edit: false }) } as Response;
  });
  render(<SessionGate><NotesPage /></SessionGate>);
  await screen.findByText("Launch in March");
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});

it("corrects notes from their own words, with a reason", async () => {
  const path = "/api/notes/k1/correct";
  const server = open([{ ...NOTE }], { [`POST ${path}`]: { id: "k2" } });
  fireEvent.click(await screen.findByRole("button", { name: "Correct: Q3 notes" }));
  const text = await screen.findByLabelText("Notes or transcript");
  expect(text).toHaveValue("The board met.");
  fireEvent.change(text, { target: { value: "The board met twice." } });
  expect(button("Save")).toBeDisabled();
  pick("Why are you changing it?", "There were two sittings");
  fireEvent.click(button("Save"));
  await waitFor(() => expect(sent(server, path)).toEqual([{ raw_text: "The board met twice.", reason: "There were two sittings" }]));
});

it("keeps replaced notes with what was decided from them, and offers nothing more to do on them", async () => {
  const decided = { id: "g9", note_id: "k1", kind: "decision", suggested_text: "Launch", final_text: "Launch", quote: "We launch.", status: "approved", decided_by: "Pat Lee", person: null, stance: null };
  open([
    { ...NOTE, id: "k2", corrects_id: "k1", corrected_by: "Sam Roy", correction_reason: "Two sittings" },
    { ...NOTE, corrected_in: "k2", suggestions: [decided] },
  ]);
  expect(await screen.findByText("Corrected by Sam Roy: Two sittings")).toBeInTheDocument();
  expect(screen.getByText("The AI found nothing new to suggest.")).toBeInTheDocument();
  expect(screen.getByText(/Newer notes replaced these/)).toHaveTextContent("What was decided from them stays:");
  expect(screen.getAllByRole("button", { name: "Correct: Q3 notes" })).toHaveLength(1);
  expect(screen.getByText("Recorded as a proposed decision", { exact: false })).toBeInTheDocument();
});

const NOTE = {
  id: "k1", meeting_id: "m1", document_id: "d3", title: "Q3 notes", sensitivity: 1, consent_note: "Asked.", consent_recorded_by: "Pat Lee",
  created_at: "2026-07-01T09:00:00Z", status: "done", unread_parts: 0, suggestions: [] as object[],
  corrects_id: null as string | null, corrected_by: null as string | null, correction_reason: null as string | null, corrected_in: null as string | null,
};

/** The notes page with these notes, whose text is "The board met." */
function open(notes: object[], writes = {}, status?: string) {
  const server = serve({ writes });
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => {
    const at = String(input).split("?")[0];
    const body = at === "/api/notes" && !init?.method?.match(/POST/) ? { notes, withheld: 0 } : at === "/api/documents/d3/text" ? { text: "The board met.\n" } : null;
    if (status && at === "/api/meetings") {
      const all = (await (await ordinary(input, init)).json()) as object[];
      return { ok: true, status: 200, json: async () => all.map((m) => ({ ...m, status })) } as Response;
    }
    return body ? ({ ok: true, status: 200, statusText: "", json: async () => body } as Response) : ordinary(input, init);
  });
  render(<NotesPage />);
  return server as jest.Mock;
}

it("offers no decision to approve once the meeting is closed, but still the work to give out", async () => {
  const waiting = (id: string, kind: string) => ({ id, note_id: "k1", kind, suggested_text: `The ${kind}`, final_text: null, quote: "We launch.", status: "pending", decided_by: null, person: null, stance: null });
  open([{ ...NOTE, suggestions: [waiting("g1", "decision"), waiting("g2", "action")] }], {}, "completed");
  expect(await screen.findByText(/This meeting is closed, so its decisions can no longer change/)).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Review" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(2);
});

it("asks before rejecting a suggestion, and sends the reason when one is typed", async () => {
  const waiting = { id: "g1", note_id: "k1", kind: "decision", suggested_text: "The decision", final_text: null, quote: "We launch.", status: "pending", decided_by: null, person: null, stance: null };
  const path = "/api/notes/suggestions/g1/reject";
  const server = open([{ ...NOTE, suggestions: [waiting] }], { [`POST ${path}`]: { ...waiting, status: "rejected" } });
  fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
  expect(button("Not yet")).toHaveFocus();
  fireEvent.click(button("Not yet"));
  expect(screen.getByRole("button", { name: "Reject" }).closest("li")).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(server.mock.calls.filter(([url]) => url === path)).toEqual([]);
  pick("Why? (optional)", "Said in jest");
  fireEvent.click(button("Yes, reject"));
  await waitFor(() => expect(sent(server, path)).toEqual([{ reason: "Said in jest" }]));
});
