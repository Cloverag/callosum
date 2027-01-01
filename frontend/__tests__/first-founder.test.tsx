/** What a founder does before anything else: says who they are, and brings in a file (P6.5). */

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DocumentsPage from "../src/app/documents/page";
import SettingsPage from "../src/app/settings/page";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import { SessionGate } from "../src/components/session-gate";
import type { AuthContext } from "../src/lib/auth";
import { timeIn, zoneOptions } from "../src/lib/profile";
import { SESSION, serve } from "../test-support/server";

jest.mock("next/navigation", () => ({
  usePathname: () => "/documents",
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const as = (page: React.ReactNode, who: Partial<AuthContext> = {}) =>
  render(<SessionGate initial={{ ...SESSION, ...who }}>{page}</SessionGate>);
const withLevel = (default_sensitivity: 0 | 1 | 2 | 3) => ({ company: { ...SESSION.company!, default_sensitivity } });
const box = (name: RegExp | string) => screen.getByLabelText(name) as HTMLInputElement;
const sent = (server: jest.Mock, write: string) =>
  server.mock.calls.filter(([url, init]) => `${init?.method} ${String(url).split("?")[0]}` === write);

async function addDocument(who: Partial<AuthContext> = {}, answer: object = {}) {
  const server = serve({ writes: { "POST /api/documents/read-file": { text: "The board met.", pages_without_text: [], has_pictures: false, ...answer } } });
  as(<DocumentsPage />, who);
  await screen.findAllByText("Board deck");
  fireEvent.click(screen.getAllByRole("button", { name: /add a document/i })[0]);
  return server;
}
const choose = (name: string, content = "x") =>
  act(async () => void fireEvent.change(box(/^file/i), { target: { files: [new File([content], name)] } }));

describe("a file", () => {
  it("fills in the text and the title, and saves neither", async () => {
    const server = await addDocument();
    await choose("Q3_board_deck.pdf");
    expect(box("Source text").value).toBe("The board met.");
    expect(box("Title").value).toBe("Q3 board deck");
    expect(String(sent(server, "POST /api/documents/read-file")[0][0])).toContain("kind=pdf");
    expect(sent(server, "POST /api/documents/intake")).toHaveLength(0);
  });

  it("names the pages that gave no words, and says pictures were not read", async () => {
    await addDocument({}, { pages_without_text: [2, 5], has_pictures: true });
    await choose("deck.pdf");
    expect(screen.getByText(/Pages 2 and 5 have little or no text/)).toHaveTextContent(/pictures or charts, which were not read/);
  });

  it("is added to what somebody typed, and replaces only what another file gave", async () => {
    await addDocument();
    await choose("one.txt");
    await choose("two.txt");
    expect(box("Source text").value).toBe("The board met.");
    fireEvent.change(box("Source text"), { target: { value: "My own words." } });
    await choose("three.txt");
    expect(box("Source text").value).toBe("My own words.\n\nThe board met.");
  });

  it("still being read when the form is closed does not turn up in the next one", async () => {
    const server = await addDocument();
    let finish: (answer: object) => void = () => {};
    server.mockImplementationOnce(() => new Promise((r) => { finish = r as typeof finish; }));
    await choose("slow.pdf");
    expect(screen.getByRole("button", { name: "Add document" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: /discard|close without/i }));
    await act(async () => finish({ ok: true, status: 200, json: async () => ({ text: "Late.", pages_without_text: [], has_pictures: false }) }));
    fireEvent.click(screen.getAllByRole("button", { name: /add a document/i })[0]);
    expect(box("Source text").value).toBe("");
    expect(box("Title").value).toBe("");
  });

  it.each([["old.doc", "x"], ["slides.pptx", "x"], ["no-ending", "x"]])("of another kind (%s) is refused before it is sent", async (name, content) => {
    const server = await addDocument();
    await choose(name, content);
    expect(screen.getByRole("alert")).toHaveTextContent(/Save it as a PDF first/);
    expect(sent(server, "POST /api/documents/read-file")).toHaveLength(0);
  });

  it("that is too large is refused before it is sent", async () => {
    const server = await addDocument();
    const large = new File(["x"], "large.pdf");
    Object.defineProperty(large, "size", { value: 10 * 1024 * 1024 + 1 });
    await act(async () => void fireEvent.change(box(/^file/i), { target: { files: [large] } }));
    expect(screen.getByRole("alert")).toHaveTextContent(/larger than 10 MB/);
    expect(sent(server, "POST /api/documents/read-file")).toHaveLength(0);
  });

  it("that the server cannot read says why, and the form can still be used", async () => {
    await addDocument();
    serve({ fail: ["POST /api/documents/read-file"] });
    await choose("broken.pdf");
    expect(screen.getByRole("alert")).toHaveTextContent("The server said no.");
    fireEvent.change(box("Title"), { target: { value: "Memo" } });
    fireEvent.change(box("Source text"), { target: { value: "Typed." } });
    fireEvent.change(box("Who may read it"), { target: { value: "2" } });
    expect(screen.getByRole("button", { name: "Add document" })).toBeEnabled();
  });
});

describe("who may read something new", () => {
  it("starts on the level the company chose, says so, and can be changed", async () => {
    await addDocument(withLevel(2));
    expect(box("Who may read it").value).toBe("2");
    expect(screen.getByText(/Your company starts here/)).toBeInTheDocument();
    fireEvent.change(box("Who may read it"), { target: { value: "0" } });
    expect(screen.getByText(/usually chooses Internal, which is more private/)).toBeInTheDocument();
    fireEvent.change(box("Who may read it"), { target: { value: "" } });
    expect(box("Who may read it").value).toBe("");
  });

  it("is asked each time when the company chose none", async () => {
    await addDocument();
    expect(box("Who may read it").value).toBe("");
  });
});

describe("Settings", () => {
  it("saves the company against the version that was read, with an empty field cleared", async () => {
    const server = serve();
    as(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Edit the company" }));
    fireEvent.change(box(/start as/), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent(server, "PATCH /api/company")).toHaveLength(1));
    expect(JSON.parse(sent(server, "PATCH /api/company")[0][1].body)).toEqual({
      expected_version: 4, name: "Aster", stage: "seed", industry: null, time_zone: null, board_meets: null, reminder_days: 7, default_sensitivity: 2,
    });
    expect(await screen.findByText("The company is saved.")).toBeInTheDocument();
  });

  it("lets a director change themselves and not the company", () => {
    serve();
    as(<SettingsPage />, { role: "director", can_edit: false });
    expect(screen.getByText("Aster")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit the company" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit your details" }));
    expect(within(screen.getByRole("dialog")).getByDisplayValue("Pat Lee")).toBeInTheDocument();
  });

  it("offers no editing at all in the public demo", () => {
    serve();
    as(<SettingsPage />, { can_edit: false, can_edit_self: false });
    expect(screen.queryByRole("button", { name: /^edit/i })).toBeNull();
  });
});

describe("time zones", () => {
  it("keeps a saved zone on the list, and says the day when it is another one there", () => {
    expect(zoneOptions("Somewhere/Old").map((z) => z.id)).toContain("Somewhere/Old");
    const at = new Date("2026-07-01T12:00:00Z");
    const there = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].map((zone) => timeIn(zone, at));
    expect(there.some((t) => t.includes(" on "))).toBe(true);
  });

  it("tells whoever plans a meeting what time it is for the company, only when that differs", async () => {
    serve();
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const form = <MeetingForm open editing={null} defaultDate={new Date("2027-01-15T12:00:00")} onClose={() => {}} />;
    const { unmount } = as(form, { company: { ...SESSION.company!, time_zone: here } });
    expect(screen.queryByText(/For the company it starts at/)).toBeNull();
    unmount();
    as(form, { company: { ...SESSION.company!, time_zone: "Pacific/Marquesas" } });
    expect(await screen.findByText(/For the company it starts at/)).toBeInTheDocument();
  });
});
