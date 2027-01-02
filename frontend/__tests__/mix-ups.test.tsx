import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MeetingForm } from "../src/app/calendar/meeting-form";
import DecisionsPage from "../src/app/decisions/page";
import { IntakeDialog } from "../src/app/documents/intake-dialog";
import FactsPage from "../src/app/facts/page";
import PreparePage from "../src/app/prepare/page";
import { AssistantView } from "../src/components/assistant/views";
import { RecordDialog } from "../src/components/record-dialog";
import { SessionGate } from "../src/components/session-gate";
import { boardMembersApi } from "../src/lib/board-members";
import { commitmentsApi } from "../src/lib/commitments";
import { decisionsApi } from "../src/lib/decisions";
import type { Document } from "../src/lib/documents";
import { factsApi, type Fact } from "../src/lib/facts";
import { graphApi } from "../src/lib/graph";
import { ApiError } from "../src/lib/http";
import { forgetDrafts } from "../src/lib/kept";
import { meetingsApi, type Meeting } from "../src/lib/meetings";
import { packsApi } from "../src/lib/packs";
import { outcomeFields } from "../src/lib/record-fields";
import { serve } from "../test-support/server";

/** What belongs to one record, person or day never turns up on another. */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions", useRouter: () => ({ push: jest.fn() }) }));

beforeEach(() => {
  forgetDrafts();
  serve();
});
afterEach(() => jest.restoreAllMocks());

describe("a decision whose outcome was refused", () => {
  const add = async (title: string, outcome: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Add decision" }));
    const form = within(await screen.findByRole("dialog"));
    fireEvent.change(form.getByLabelText("Meeting"), { target: { value: "m1" } });
    fireEvent.change(form.getByLabelText("Decision"), { target: { value: title } });
    fireEvent.change(form.getByLabelText(/^Outcome/), { target: { value: outcome } });
    await act(async () => void fireEvent.click(form.getByRole("button", { name: "Add decision" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };

  it("is said to be half recorded, and the next one is added as its own", async () => {
    const create = jest.spyOn(decisionsApi, "create").mockImplementation(async (b) => ({ id: `new ${b.title}`, version: 1, ...b }) as never);
    const settle = jest.spyOn(decisionsApi, "settle").mockRejectedValueOnce(new ApiError(500, "internal", "x")).mockResolvedValue({} as never);
    render(<SessionGate><DecisionsPage /></SessionGate>);
    await screen.findByText("Adopt the plan");

    await add("Sell the Berlin office", "approved");
    expect(screen.getByText("“Sell the Berlin office” was added, but its outcome was not recorded. Record it on the decision.")).toBeInTheDocument();
    expect(screen.queryByText("Decision added.")).toBeNull();

    await add("Open one in Paris", "rejected");
    expect(create.mock.calls.map(([b]) => b.title)).toEqual(["Sell the Berlin office", "Open one in Paris"]);
    expect(settle.mock.calls.map(([id, to]) => `${id}: ${to}`)).toEqual(["new Sell the Berlin office: approved", "new Open one in Paris: rejected"]);
    expect(screen.queryByText(/its outcome was not recorded/)).toBeNull();
  });
});

it("keeps what was typed for the record it was typed for", () => {
  const open = (record: string) => render(<RecordDialog title="Record the outcome" record={record} description="" fields={outcomeFields} onSave={async () => {}} onClose={() => {}} />);
  const outcome = () => screen.getByLabelText(/What did the board decide/);
  const first = open("a");
  fireEvent.change(outcome(), { target: { value: "approved" } });
  first.unmount(); // left by Back, without closing the form

  const second = open("b");
  expect(outcome()).toHaveValue("");
  second.unmount();
  open("a");
  expect(outcome()).toHaveValue("approved");
});

it("forgets a document's text once it is discarded", async () => {
  const doc = (id: string, title: string) => ({ id, title, sensitivity: 1 }) as Document;
  const props = { onIngested: () => {}, onClose: () => {} };
  const { rerender } = render(<IntakeDialog open supersedes={doc("a", "Lease")} {...props} />);
  fireEvent.change(screen.getByLabelText("Source text"), { target: { value: "The lease" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  rerender(<IntakeDialog open={false} supersedes={null} {...props} />);
  rerender(<IntakeDialog open supersedes={doc("b", "Payroll")} {...props} />);
  expect(await screen.findByLabelText("Source text")).toHaveValue("");
});

describe("a meeting without a day", () => {
  const draft = { id: "m", title: "Offsite", status: "draft", scheduled_start: null, scheduled_end: null, location: null, version: 1 } as unknown as Meeting;

  it("is renamed without being given one", async () => {
    const update = jest.spyOn(meetingsApi, "update").mockResolvedValue({ ...draft, version: 2 });
    render(<MeetingForm open editing={draft} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Offsite 2027" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save changes" })));
    expect(update).toHaveBeenCalledWith("m", 1, { title: "Offsite 2027" });
  });

  it("needs one to be scheduled, and so does a new meeting", () => {
    const { unmount } = render(<MeetingForm open editing={draft} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "scheduled" } });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    unmount();
    render(<MeetingForm open editing={null} defaultTitle="Offsite" said="offsite" onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Create meeting" })).toBeDisabled();
  });
});

it("adds documents to the newest pack, which the server lists first", async () => {
  const pack = (id: string, version_no: number, status: string) => ({ id, version_no, status, title: "Pack", items: [], withheld_items: 0, meeting_id: "m1" });
  jest.spyOn(packsApi, "list").mockResolvedValue([pack("new", 2, "draft"), pack("old", 1, "published")] as never);
  render(<SessionGate><PreparePage /></SessionGate>);
  expect(await screen.findByRole("link", { name: "Add documents to the pack" })).toHaveAttribute("href", "/packs#new");
});

it("says who is speaking where a quote stands, so a wrong name is seen before it is approved", async () => {
  const fact = { id: "a", kind: "add_relationship", source: "Marcus", type: "APPROVED", target: "Reject Model B", attributes: {}, twins: [], quote: "We're not doing Model B.", speaker: "RAJ", in_text: true, line: null, document_id: "d", document_title: "Doc", created_at: "2026-01-01T00:00:00Z" } as unknown as Fact;
  jest.spyOn(factsApi, "list").mockResolvedValue({ facts: [fact, { ...fact, id: "b", quote: "Costs rise.", speaker: null }], total: 2, withheld: 0, by_document: {} });
  render(<SessionGate><FactsPage /></SessionGate>);
  expect((await screen.findAllByText(/^Under/)).map((e) => e.textContent)).toEqual(["Under “RAJ:” in the transcript"]);
});

it("still counts a fact that waits after somebody else decided one", async () => {
  const fact = (id: string) => ({ id, kind: "add_entity", source: `Name ${id}`, type: "Person", target: null, attributes: {}, twins: [], quote: null, in_text: true, line: null, document_id: "d", document_title: "Doc", created_at: "2026-01-01T00:00:00Z" }) as unknown as Fact;
  jest.spyOn(factsApi, "list")
    .mockResolvedValueOnce({ facts: [fact("a"), fact("b"), fact("c")], total: 3, withheld: 0, by_document: {} })
    .mockResolvedValue({ facts: [fact("c")], total: 1, withheld: 0, by_document: {} });
  jest.spyOn(factsApi, "decide").mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new ApiError(409, "conflict", "Decided already."));
  const { container } = render(<SessionGate><FactsPage /></SessionGate>);
  const approveFirst = async () => {
    await act(async () => void fireEvent.click(container.querySelector("[data-approve]")!));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Yes, approve/ })));
  };
  await screen.findByText("3 waiting");
  await approveFirst();
  expect(await screen.findByText("2 waiting")).toBeInTheDocument();
  await approveFirst();
  expect(await screen.findByText("1 waiting")).toBeInTheDocument();
  expect(screen.queryByText(/All done/)).toBeNull();
});

describe("in the panel", () => {
  it("two people with one first name are both named, and a whole name is one of them", async () => {
    jest.spyOn(boardMembersApi, "list").mockResolvedValue([{ id: "1", full_name: "Priya Nair" }, { id: "2", full_name: "Priya Shah" }] as never);
    jest.spyOn(commitmentsApi, "brief").mockResolvedValue([{ id: "c", title: "Send it", owner_board_member_id: "2", status: "open", due_date: null, updates: [] }] as never);
    const { unmount } = render(<AssistantView view="owes" about="Priya" say={() => {}} />);
    expect(await screen.findByText("More than one person is called Priya. Priya Nair and Priya Shah together have 1 commitment still open.")).toBeInTheDocument();
    unmount();
    render(<AssistantView view="owes" about="priya nair" say={() => {}} />);
    expect(await screen.findByText("Priya Nair has no commitment still open.")).toBeInTheDocument();
  });

  it("a decision two people opposed is one decision", async () => {
    const edge = (id: string, who: string) => ({ id, source: who, target: "d", sourceLabel: who, targetLabel: "Open in Berlin", relation: "OPPOSED", quote: "I am against this.", documentId: "x", document: "Notes" });
    jest.spyOn(decisionsApi, "brief").mockResolvedValue([]);
    jest.spyOn(graphApi, "get").mockResolvedValue({ documents: [], nodes: [], edges: [edge("1", "Ana"), edge("2", "Raj")], totalNodes: 0, totalEdges: 2, withheldNodes: 0, withheldEdges: 0, truncated: false });
    render(<AssistantView view="opposed" say={() => {}} />);
    expect(await screen.findByText("1 decision on record was opposed.")).toBeInTheDocument();
  });
});
