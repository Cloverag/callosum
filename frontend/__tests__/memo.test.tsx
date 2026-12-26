import { act, fireEvent, render, screen } from "@testing-library/react";
import { Memo } from "@/components/memo";
import { PalettePicker, THEME_SCRIPT } from "@/components/theme";
import { setLook } from "@/lib/look";

afterEach(() => act(() => { setLook("memo", "3d"); setLook("palette", "midnight"); }));
const memo = () => screen.getByRole("button", { name: /memo the elephant/i });

it("says the next thing on each press, and asks it when told to", () => {
  const say = jest.fn();
  render(<Memo say={say} lines={[{ text: "One is late.", ask: "Show overdue commitments" }, { text: "Two facts wait." }]} />);
  expect(screen.queryByText("One is late.")).toBeNull();
  fireEvent.click(memo());
  fireEvent.click(screen.getByRole("button", { name: "Show me" }));
  expect(say).toHaveBeenCalledWith("Show overdue commitments");
  fireEvent.click(memo());
  expect(screen.getByText("Two facts wait.")).toBeInTheDocument();
  fireEvent.keyDown(memo(), { key: "Escape" });
  expect(screen.queryByText("Two facts wait.")).toBeNull();
});

it("is blocks, or flat, or not there", () => {
  const { container } = render(<Memo />);
  expect(container.querySelector("svg")).toBeNull();
  act(() => setLook("memo", "2d"));
  expect(container.querySelector("svg")).not.toBeNull();
  act(() => setLook("memo", "off"));
  expect(container).toBeEmptyDOMElement();
});

it("keeps the chosen colours, and puts them back before the first paint", () => {
  render(<PalettePicker />);
  fireEvent.click(screen.getByRole("button", { name: "Marigold" }));
  expect(screen.getByRole("button", { name: "Marigold" })).toHaveAttribute("aria-pressed", "true");
  delete document.documentElement.dataset.palette;
  new Function(THEME_SCRIPT)();
  expect(document.documentElement.dataset.palette).toBe("marigold");
  // A value nobody offers is not written.
  delete document.documentElement.dataset.palette;
  localStorage.setItem("meridian.palette", "nonsense");
  new Function(THEME_SCRIPT)();
  expect(document.documentElement.dataset.palette).toBeUndefined();
});
