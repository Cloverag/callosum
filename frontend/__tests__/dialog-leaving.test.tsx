import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
