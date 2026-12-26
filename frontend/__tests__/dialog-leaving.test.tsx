import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DecideFact } from "../src/app/facts/decide-fact";
import { reloadIfStale } from "../src/lib/stale-page";
import { ApiError } from "../src/lib/http";
import { RecordDialog } from "../src/components/record-dialog";
import { Said, useSaid } from "../src/components/ui/said";

const fields = [{ name: "title", label: "Title", required: true }];

/** A form is left on purpose or not at all. */
describe("leaving a form", () => {
  const open = (onSave: () => Promise<void>, onClose = jest.fn()) => {
    const view = render(<RecordDialog title="Add" description="" fields={fields} onSave={onSave} onClose={onClose} />);
    return { onClose, ...view };
  };

  it("asks before Cancel throws away what was typed", async () => {
    const { onClose } = open(async () => {});
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hire" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Discard what you typed?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("asks about text kept from before, too", async () => {
    open(async () => {}).unmount();
    const first = open(async () => {});
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Kept" } });
    first.unmount(); // Back, or a link
    const { onClose } = open(async () => {});
    expect(screen.getByLabelText("Title")).toHaveValue("Kept");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Discard what you typed?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  });

  it("asks on the browser's Back as well, and leaves the page only when nothing is open", async () => {
    const history = new EventTarget();
    Object.assign(window, { navigation: Object.assign(history, { currentEntry: { index: 1 }, entries: () => [{ sameDocument: true }] }) });
    const back = () => {
      const e = Object.assign(new Event("navigate", { cancelable: true }), { navigationType: "traverse" });
      act(() => void history.dispatchEvent(e));
      return e.defaultPrevented; // stopped
    };
    const { onClose, unmount } = open(async () => {});
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hire" } });
    expect(back()).toBe(true);
    expect(await screen.findByText("Discard what you typed?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    unmount();
    expect(back()).toBe(false);
    Reflect.deleteProperty(window, "navigation");
  });

  it("cannot be left, or saved twice, while it is saving, and keeps the focus when that fails", async () => {
    let fail: (e: Error) => void = () => {};
    const onSave = jest.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    const { onClose } = open(onSave);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hire" } });
    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveFocus()); // where an open form starts
    save.focus();
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Discard what you typed?")).toBeNull();
    expect(onSave).toHaveBeenCalledTimes(1);
    fail(new Error("offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent("That was not saved");
    expect(save).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });
});

it("says the same thing again when it happens again", () => {
  function Page() {
    const [said, say] = useSaid();
    return <><button onClick={() => say("Decision added.")}>add</button><Said>{said}</Said></>;
  }
  jest.useFakeTimers();
  render(<Page />);
  fireEvent.click(screen.getByText("add"));
  expect(screen.getByText("Decision added.")).toBeInTheDocument();
  act(() => void jest.advanceTimersByTime(6100));
  expect(screen.queryByText("Decision added.")).toBeNull();
  fireEvent.click(screen.getByText("add"));
  expect(screen.getByText("Decision added.")).toBeInTheDocument();
  jest.useRealTimers();
});

it("saves on Enter, once there is something to save", async () => {
  const onSave = jest.fn(async () => {});
  render(<RecordDialog title="Add another" description="" fields={fields} onSave={onSave} onClose={jest.fn()} />);
  const line = screen.getByLabelText("Title");
  fireEvent.keyDown(line, { key: "Enter" });
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.change(line, { target: { value: "Hire" } });
  await act(async () => void fireEvent.keyDown(line, { key: "Enter" }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

it.each(["Approve", "Reject"])("asks before %s, on the safe answer, and Escape takes it back", (press) => {
  const onDecide = jest.fn();
  render(<DecideFact name="Ana Ito" busy={false} disabled={false} onDecide={onDecide} />);
  fireEvent.click(screen.getByRole("button", { name: `${press}: Ana Ito` }));
  expect(screen.getByRole("button", { name: "Not yet" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.getByRole("button", { name: `${press}: Ana Ito` })).toHaveFocus();
  expect(onDecide).not.toHaveBeenCalled();
});

it("does not reload a page that is offline", () => {
  const online = jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const reload = jest.fn();
  const missing = Object.assign(new Error("gone"), { name: "ChunkLoadError" });
  reloadIfStale(missing, reload);
  expect(reload).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  reloadIfStale(missing, reload);
  expect(reload).toHaveBeenCalledTimes(1);
  online.mockRestore();
});

/** Seven forms once said why they were not saved below the edge of what scrolls. */
it("says why it was not saved beside the button, and offers a way to sign in that keeps the text", async () => {
  render(<RecordDialog title="Add one more" description="" fields={fields} onSave={async () => { throw new ApiError(401, "unauthenticated", "x"); }} onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hire" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const why = await screen.findByRole("alert");
  expect(why).toHaveTextContent("That was not saved.");
  expect(why.parentElement).toContainElement(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("target", "_blank");
  expect(screen.getByLabelText("Title")).toHaveValue("Hire");
});

it("finds fault with an email only once the reader has left it", () => {
  render(<RecordDialog title="Add mail" description="" fields={[{ name: "mail", label: "Email", kind: "email" }]} onSave={async () => {}} onClose={jest.fn()} />);
  const box = screen.getByLabelText(/Email/);
  fireEvent.change(box, { target: { value: "a" } });
  expect(screen.queryByText(/not a whole email/)).toBeNull();
  fireEvent.blur(box);
  expect(box).toHaveAccessibleDescription("This is not a whole email address.");
  expect(box).toHaveAttribute("aria-invalid", "true");
});
