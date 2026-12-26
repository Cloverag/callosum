import { act, fireEvent, render, screen } from "@testing-library/react";
import { useReturn } from "@/lib/use-return";

let pathname = "/decisions";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));

function Shell({ links }: { links: string[] }) {
  useReturn();
  return <main id="main">{links.map((href, i) => <a key={i} href={href} onClick={(e) => e.preventDefault()}>{`${href} ${i}`}</a>)}</main>;
}

it("takes the reader back to the link they left, once the list is there again", () => {
  jest.useFakeTimers();
  const visits = Object.assign(new EventTarget(), { currentEntry: { key: "list" } });
  Object.assign(window, { navigation: visits });
  const list = ["/documents/1", "/documents/2", "/documents/2"];
  const { rerender } = render(<Shell links={list} />);
  const main = screen.getByRole("main");
  Object.defineProperty(main, "scrollHeight", { configurable: true, get: () => (main.childElementCount > 1 ? 2000 : 100) });
  main.scrollTop = 556;
  fireEvent.click(screen.getByText("/documents/2 2"));

  visits.currentEntry = { key: "document" };
  main.scrollTop = 0;
  pathname = "/documents/2";
  rerender(<Shell links={["/documents"]} />);
  act(() => void visits.dispatchEvent(Object.assign(new Event("navigate"), { navigationType: "traverse", destination: { key: "list" } })));
  pathname = "/decisions";
  rerender(<Shell links={[]} />); // still loading
  act(() => void jest.advanceTimersByTime(200));
  expect(main.scrollTop).toBe(0);
  rerender(<Shell links={list} />);
  act(() => void jest.advanceTimersByTime(200));
  expect(main.scrollTop).toBe(556);
  expect(screen.getByText("/documents/2 2")).toHaveFocus();
  jest.useRealTimers();
  Reflect.deleteProperty(window, "navigation");
});
