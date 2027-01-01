import { fireEvent, render, screen, within } from "@testing-library/react";

import { SinceLastMeeting } from "../src/app/prepare/since-last-meeting";
import { suggestAgenda } from "../src/lib/prep";
import type { PackReview } from "../src/lib/packs";

const change = (what: string, from: string | null = null, to: string | null = null) => ({ what, from, to, at: "2026-07-02T09:00:00Z" });
const review = (more: object) => ({
  changed_since: "2026-07-01T09:00:00Z", changed_commitments_withheld: 0,
  changed_commitments: [{
    id: "c1", title: "Send the forecast", decision_id: "x1", decision_title: "Adopt the plan", owner_name: "Pat Lee", due_date: "2026-08-01", status: "open",
    changes: [change("new"), change("owner", "Sam Roy", "Pat Lee"), change("due_date", "2026-07-15", "2026-08-01")],
  }],
  ...more,
}) as unknown as PackReview;

it("says each change in words, links the decision and counts what is withheld", () => {
  render(<SinceLastMeeting review={review({ changed_commitments_withheld: 2 })} />);
  const card = within(screen.getByRole("region", { name: "Since the last meeting" }));
  expect(card.getByText("New")).toBeInTheDocument();
  expect(card.getByText("Owner changed from Sam Roy to Pat Lee")).toBeInTheDocument();
  expect(card.getByText("Due date moved from Jul 15, 2026 to Aug 1, 2026")).toBeInTheDocument();
  expect(card.getByRole("link", { name: "Adopt the plan" })).toHaveAttribute("href", "/decisions/x1");
  expect(card.getByText("2 changed commitments are above your clearance.")).toBeInTheDocument();
});

it("draws thirty changes, and the rest when asked", () => {
  const [one] = review({}).changed_commitments;
  render(<SinceLastMeeting review={review({ changed_commitments: Array.from({ length: 31 }, (_, i) => ({ ...one, id: `c${i}`, title: `Work ${i}` })) })} />);
  expect(screen.queryByText("Work 30")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show all 31" }));
  expect(screen.getByText("Work 30")).toBeInTheDocument();
});

it("is not there when the board has not met before", () => {
  const { container } = render(<SinceLastMeeting review={review({ changed_since: null, changed_commitments: [] })} />);
  expect(container).toBeEmptyDOMElement();
});

it("gives blocked and moved work its reason in the suggestion", () => {
  const work = (id: string, status: string) => ({ id, title: id, status, due_date: "2026-08-01" });
  const reasons = suggestAgenda([work("c1", "open"), work("c2", "blocked")] as never, [], [], "2026-07-03", review({}).changed_commitments).map((s) => s.reason);
  expect(reasons).toEqual(["Its due date moved from Jul 15, 2026 to Aug 1, 2026.", "Blocked work."]);
});
