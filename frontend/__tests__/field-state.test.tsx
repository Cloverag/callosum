import { render, screen } from "@testing-library/react";
import { FieldValue, NOT_MEASURED } from "../src/components/ui/field-value";
import {
  measured,
  notMeasured,
  withheld,
} from "../src/lib/field-state";

/**
 * The four data states from `docs/ux/dashboard-content-spec.md`.
 *
 * The case that matters most is the third one below: a measured `0` and an
 * unmeasured field are different facts, and every previous encoding of them —
 * `number | null` read through a truthiness check — collapsed the two. That is
 * the bug the whole module exists to make unrepresentable, so it is tested
 * first and directly rather than implied by a rendering test.
 */
describe("FieldState", () => {
  it("renders an em dash for an unmeasured field, never a zero", () => {
    render(<FieldValue state={notMeasured<number>("the queue was never populated")} />);
    const el = screen.getByText(NOT_MEASURED);
    expect(el).toBeInTheDocument();
    // The reason has to reach a screen reader too — an unexplained em dash is
    // indistinguishable from a rendering bug.
    expect(el).toHaveAttribute("aria-label", "Not measured — the queue was never populated");
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("renders a measured zero as a zero", () => {
    render(<FieldValue state={measured(0)} />);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.queryByText(NOT_MEASURED)).not.toBeInTheDocument();
  });

  it("discloses withheld content as a count and not a title", () => {
    render(<FieldValue state={withheld<number>(3)} />);
    expect(screen.getByText("3 withheld")).toBeInTheDocument();
  });
});
