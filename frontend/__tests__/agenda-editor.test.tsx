import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgendaEditor } from "../src/app/prepare/agenda-editor";
import { agendaApi, type AgendaItem } from "../src/lib/agenda";
import { ApiError } from "../src/lib/http";

jest.mock("../src/lib/agenda", () => {
  const actual = jest.requireActual("../src/lib/agenda");
  return { ...actual, agendaApi: { list: jest.fn(), update: jest.fn(), remove: jest.fn(), reorder: jest.fn(), create: jest.fn() } };
});

const api = agendaApi as unknown as Record<"list" | "update" | "remove" | "reorder" | "create", jest.Mock>;

function item(over: Partial<AgendaItem>): AgendaItem {
  return {
    id: "a-1", meeting_id: "m-1", workspace_id: "w", title: "Pricing", description: null,
    duration_minutes: 15, presenter: "Raj", position: 1, version: 1,
    created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z",
    source_commitment_id: null, source_decision_id: null, ...over,
  };
}

const A = item({});
const B = item({ id: "a-2", title: "Hiring", position: 2, duration_minutes: null, presenter: null, version: 4 });

beforeEach(() => jest.clearAllMocks());

it("shows each item, an untimed item as untimed, and the total time", () => {
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={jest.fn()} />);
  expect(screen.getByText("Untimed")).toBeTruthy();
  expect(screen.getByText(/min planned/)).toHaveTextContent("15 min planned across 1 of 2 items. Untimed items are not counted.");
});

it("move down sends the swapped order and adopts the server's list", async () => {
  const onChange = jest.fn();
  api.reorder.mockResolvedValue([B, A]);
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={onChange} />);

  expect((screen.getByLabelText('Move "Pricing" up') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Move "Pricing" down'));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith([B, A]));
  expect(api.reorder).toHaveBeenCalledWith("m-1", ["a-2", "a-1"]);
});

it("an edit sends the item's version and only what changed; an empty minutes field clears the timebox", async () => {
  const onChange = jest.fn();
  api.update.mockResolvedValue({ ...A, duration_minutes: null, version: 2 });
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={onChange} />);

  fireEvent.click(screen.getByLabelText('Edit "Pricing"'));
  fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "" } });
  fireEvent.click(screen.getByText("Save"));

  await waitFor(() => expect(onChange).toHaveBeenCalled());
  // Only the changed field: #227 records `changed_fields` in the audit trail.
  expect(api.update).toHaveBeenCalledWith("a-1", { expected_version: 1, duration_minutes: null });
});

it("a refused edit keeps the form open with what was typed, and says why", async () => {
  api.update.mockRejectedValue(new ApiError(409, "conflict", "meeting in progress"));
  render(<AgendaEditor meetingId="m-1" items={[A]} onChange={jest.fn()} />);

  fireEvent.click(screen.getByLabelText('Edit "Pricing"'));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Pricing v2" } });
  fireEvent.click(screen.getByText("Save"));

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Pricing v2");
});

it("rejects a non-integer timebox before anything is sent", () => {
  render(<AgendaEditor meetingId="m-1" items={[A]} onChange={jest.fn()} />);
  fireEvent.click(screen.getByLabelText('Edit "Pricing"'));
  fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "1.5" } });

  expect(screen.getByRole("alert").textContent).toMatch(/whole number/);
  expect((screen.getByText("Save").closest("button") as HTMLButtonElement).disabled).toBe(true);
});

it("removal needs a confirm, then renumbers locally exactly as the server does", async () => {
  const onChange = jest.fn();
  api.remove.mockResolvedValue(undefined);
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={onChange} />);

  fireEvent.click(screen.getByLabelText('Remove "Pricing"'));
  expect(api.remove).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).toBe("Keep"); // focus lands on the safe choice
  fireEvent.click(screen.getByText("Remove"));

  // delete_agenda_item runs `position = position - 1` on the tail and changes no version.
  await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ ...B, position: 1 }]));
  expect(api.remove).toHaveBeenCalledWith("a-1", 1);
  expect(api.list).not.toHaveBeenCalled();
  expect(screen.getByText('"Pricing" removed from the agenda.')).toBeTruthy();
});

it("a save that changes nothing sends nothing", async () => {
  render(<AgendaEditor meetingId="m-1" items={[A]} onChange={jest.fn()} />);
  fireEvent.click(screen.getByLabelText('Edit "Pricing"'));
  fireEvent.click(screen.getByText("Save"));

  await waitFor(() => expect(screen.getByLabelText('Edit "Pricing"')).toBeTruthy());
  expect(api.update).not.toHaveBeenCalled();
});

it("cancelling an edit returns focus to the Edit button", async () => {
  render(<AgendaEditor meetingId="m-1" items={[A]} onChange={jest.fn()} />);
  fireEvent.click(screen.getByLabelText('Edit "Pricing"'));
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  fireEvent.click(screen.getByText("Cancel"));

  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Edit "Pricing"')));
});

it("a move is announced and keeps focus on the moved item", async () => {
  const { rerender } = render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={(next) => rerender(<AgendaEditor meetingId="m-1" items={next} onChange={jest.fn()} />)} />);
  api.reorder.mockResolvedValue([{ ...B, position: 1 }, { ...A, position: 2 }]);

  fireEvent.click(screen.getByLabelText('Move "Pricing" down'));

  expect(await screen.findByText('"Pricing" moved to position 2 of 2.')).toBeTruthy();
  // Now last, so its "down" is disabled; focus goes to its "up".
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Move "Pricing" up')));
});

it.each([
  [new ApiError(409, "stale_resource", "x"), /Someone else changed the agenda/],
  // "conflict" is the real code for a locked parent (meridian/api/errors.py CONFLICT).
  [new ApiError(409, "conflict", "x"), /in progress, completed or cancelled/],
  [new TypeError("fetch failed"), /Could not reach the server/],
])("explains a refused write: %s", async (error, copy) => {
  api.reorder.mockRejectedValue(error);
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={jest.fn()} />);
  fireEvent.click(screen.getByLabelText('Move "Pricing" down'));

  expect((await screen.findByRole("alert")).textContent).toMatch(copy);
});

it("removing the last item moves focus to the empty state, not the page top", async () => {
  function Host() {
    const [items, setItems] = useState([A]);
    return <AgendaEditor meetingId="m-1" items={items} onChange={setItems} />;
  }
  api.remove.mockResolvedValue(undefined);
  render(<Host />);

  fireEvent.click(screen.getByLabelText('Remove "Pricing"'));
  fireEvent.click(screen.getByText("Remove"));

  await waitFor(() => expect(document.activeElement?.textContent).toBe("Nothing is on the agenda yet."));
});

it("a remove answered 404 drops the row: the item is already gone", async () => {
  const onChange = jest.fn();
  api.remove.mockRejectedValue(new ApiError(404, "not_found", "gone"));
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={onChange} />);

  fireEvent.click(screen.getByLabelText('Remove "Pricing"'));
  fireEvent.click(screen.getByText("Remove"));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ ...B, position: 1 }]));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("a restricted item shows its slot and offers no way to change it", () => {
  const hidden = { ...A, title: "Restricted item", restricted: true };
  render(<AgendaEditor meetingId="m-1" items={[hidden, B]} onChange={jest.fn()} />);
  expect(screen.getByText("Restricted item")).toBeTruthy();
  expect(screen.queryByLabelText('Edit "Restricted item"')).toBeNull();
  expect(screen.queryByLabelText('Remove "Restricted item"')).toBeNull();
});

it("adds an item of the reader's own, and keeps the words when it is refused", async () => {
  const onChange = jest.fn();
  const C = item({ id: "a-3", title: "Budget", position: 3 });
  api.create.mockRejectedValueOnce(new ApiError(409, "conflict", "x")).mockResolvedValueOnce(C);
  render(<AgendaEditor meetingId="m-1" items={[A, B]} onChange={onChange} />);
  const box = screen.getByLabelText("New agenda item") as HTMLInputElement;
  const add = screen.getByRole("button", { name: "Add item" });
  expect(add).toBeDisabled();

  fireEvent.change(box, { target: { value: " Budget " } });
  fireEvent.click(add);
  expect(await screen.findByRole("alert")).toHaveTextContent(/can no longer change/);
  expect(box.value).toBe(" Budget ");

  fireEvent.click(add);
  await waitFor(() => expect(onChange).toHaveBeenCalledWith([A, B, C]));
  expect(api.create).toHaveBeenLastCalledWith({ meeting_id: "m-1", title: "Budget" });
  expect(box.value).toBe("");
});
