import { render, screen } from "@testing-library/react";

import { serve } from "../test-support/server";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import { stanceCount, type Decision } from "../src/lib/decisions";

/** A record above "everyone" says so, and a hidden one is never reported as nothing. */

it("never says nobody took a position when some are hidden", () => {
  const d = (stances: number, withheld_stances: number) =>
    stanceCount({ stances: Array(stances).fill({}), withheld_stances } as Decision);
  expect(d(0, 0)).toBe("No stances recorded");
  expect(d(0, 1)).toBe("Stances: 1 above your clearance");
  expect(d(1, 0)).toBe("1 stance recorded");
  expect(d(2, 1)).toBe("2 stances recorded, 1 above your clearance");
});

it.each([["decision", DecisionsPage, "Hire a CFO"], ["commitment", CommitmentsPage, "Send the forecast"]])(
  "a restricted %s is marked", async (_name, Page, title) => {
    serve();
    render(<Page />);
    await screen.findByText(title);
    expect(screen.getAllByText("Confidential")).toHaveLength(1);
  });
