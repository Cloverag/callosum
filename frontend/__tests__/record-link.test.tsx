import { fireEvent, render, screen } from "@testing-library/react";
import { RecordLink } from "../src/components/ui/record-link";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ prefetch, ...rest }: { prefetch?: boolean }) => <a data-ahead={String(prefetch)} {...rest} />,
}));

it.each([["a pointer", fireEvent.pointerEnter], ["a finger", fireEvent.touchStart], ["the keyboard", fireEvent.focus]])(
  "loads a record ahead once %s reaches its link, and not before",
  (_who, reach) => {
    render(<RecordLink href="/meetings/m-1">Q4</RecordLink>);
    const link = screen.getByRole("link", { name: "Q4" });
    expect(link).toHaveAttribute("data-ahead", "undefined");
    reach(link);
    expect(link).toHaveAttribute("data-ahead", "true");
  },
);
