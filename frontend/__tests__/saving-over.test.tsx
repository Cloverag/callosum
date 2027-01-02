/** A save never undoes what somebody else saved in between, nor changes what was not touched. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { serve, stubBrowser } from "../test-support/server";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import DocumentsPage from "../src/app/documents/page";
import PreparePage from "../src/app/prepare/page";
import SettingsPage from "../src/app/settings/page";
import { SessionGate } from "../src/components/session-gate";
import { announceSaved } from "../src/lib/saved";

jest.mock("next/navigation", () => ({ usePathname: () => "/settings", useRouter: () => ({ push: jest.fn() }) }));
beforeAll(() => stubBrowser());

const ok = (body: unknown, status = 200) => ({ ok: status < 300, status, statusText: "", json: async () => body }) as Response;
const stale = { error: { code: "stale_resource", detail: "expected version 1, current 2" } };
const z = (d: Date) => d.toISOString().replace(".000Z", "Z"); // as the server writes it
const meeting = (start: Date, end: Date, version = 1) => ({
  id: "m1", title: "Board", status: "scheduled", scheduled_start: z(start), scheduled_end: z(end), location: null, version,
  workspace_id: "w", created_by: null, created_at: "", updated_at: "", importance: "normal",
}) as never;

function patches(answers: Response[]) {
  const sent: Record<string, unknown>[] = [];
  global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") sent.push(JSON.parse(String(init.body)));
    return init?.method === "PATCH" ? answers[sent.length - 1] : answers.at(-1)!;
  }) as unknown as typeof fetch;
  return sent;
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("renames a meeting that somebody else moved, and leaves it where they put it", async () => {
  const moved = meeting(new Date(2027, 2, 8, 15), new Date(2027, 2, 8, 16), 2);
  const sent = patches([ok(stale, 409), ok(moved)]);
  render(<MeetingForm open editing={meeting(new Date(2027, 2, 1, 10), new Date(2027, 2, 1, 11))} onClose={() => {}} />);
  type("Title", "Board, renamed");
  press("Save changes");
  expect(await screen.findByText(/Mar 8, 2027, 0?3:00|Mar 8, 2027, 15:00/)).toBeInTheDocument();
  press("Keep my changes");
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({ expected_version: 2, title: "Board, renamed" });
});

it("moves a meeting on only when that was chosen here, and against what is there now", async () => {
  const draft = { ...(meeting(new Date(2027, 2, 1, 10), new Date(2027, 2, 1, 11)) as object), status: "draft" };
  const theirs = (over: object) => ok({ ...draft, version: 2, ...over });
  const moves: unknown[] = [];
  const answers = (current: Response) => {
    let refused = false;
    global.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") return current;
      if (String(url).includes("transition")) moves.push(JSON.parse(String(init.body)));
      if (refused) return current;
      refused = true;
      return ok(stale, 409);
    }) as unknown as typeof fetch;
  };
  // Only the status was changed, and somebody else renamed it.
  answers(theirs({ title: "Renamed" }));
  const onClose = jest.fn();
  const first = render(<MeetingForm open editing={draft as never} onClose={onClose} />);
  type("Status", "scheduled");
  press("Save changes");
  fireEvent.click(await screen.findByRole("button", { name: "Keep my changes" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(moves.at(-1)).toMatchObject({ expected_version: 2, new_status: "scheduled" });
  first.unmount();

  // Only the place was changed, and somebody else scheduled it.
  moves.length = 0;
  onClose.mockClear();
  answers(theirs({ status: "scheduled" }));
  render(<MeetingForm open editing={draft as never} onClose={onClose} />);
  type("Location (optional)", "Room 4");
  press("Save changes");
  fireEvent.click(await screen.findByRole("button", { name: "Keep my changes" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(moves).toEqual([]);
});

it("edits a meeting that runs past midnight where the reader is", async () => {
  const sent = patches([ok(meeting(new Date(2027, 2, 1, 23), new Date(2027, 2, 2, 0, 30), 2))]);
  render(<MeetingForm open editing={meeting(new Date(2027, 2, 1, 23, 30), new Date(2027, 2, 2, 0, 30))} onClose={() => {}} />);
  type("Title", "Renamed");
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  type("Start", "23:00");
  press("Save changes");
  await waitFor(() => expect(sent).toEqual([{ expected_version: 1, title: "Renamed", scheduled_start: new Date(2027, 2, 1, 23).toISOString() }]));
});

it("cannot save a form a second time over what somebody else saved", async () => {
  const server = serve({});
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) => (init?.method === "PATCH" ? ok(stale, 409) : ordinary(input, init)));
  render(<SessionGate><SettingsPage /></SessionGate>);
  fireEvent.click((await screen.findAllByRole("button", { name: /^(Edit|Change)/ }))[0]);
  fireEvent.change((await screen.findAllByRole("textbox"))[0], { target: { value: "Something else" } });
  press("Save");
  expect(await screen.findByText(/Someone else changed this/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("reads a page again after the assistant panel saved something", async () => {
  const server = serve({});
  render(<SessionGate><PreparePage /></SessionGate>);
  const asked = () => (server as jest.Mock).mock.calls.filter(([url]) => String(url).startsWith("/api/meetings")).length;
  await waitFor(() => expect(asked()).toBeGreaterThan(0));
  await screen.findByRole("heading", { level: 1 });
  const before = asked();
  await new Promise((done) => setTimeout(done, 400)); // an answer is shared for 0.3 s
  announceSaved();
  await waitFor(() => expect(asked()).toBeGreaterThan(before));
});

it("counts the facts of a document that are past the first page of the queue", async () => {
  const server = serve({});
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) =>
    String(input) === "/api/facts" ? ok({ facts: [], total: 70, withheld: 0, by_document: { d1: 20 } }) : ordinary(input, init));
  render(<SessionGate><DocumentsPage /></SessionGate>);
  expect(await screen.findByRole("link", { name: "20 facts to approve" })).toBeInTheDocument();
});
