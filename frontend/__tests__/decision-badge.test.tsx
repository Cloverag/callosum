import { render } from "@testing-library/react";
import { DecisionBadge } from "@/components/decision-badge";
import type { Decision } from "@/lib/decisions";
import type { GraphView } from "@/lib/graph";

it("calls a decision passed only once the memory says nothing replaced it", () => {
  const said = (memory: GraphView | null | undefined) => render(<DecisionBadge decision={{ title: "Reject B", status: "approved" } as Decision} memory={memory} />).container.textContent;
  const edge = { relation: "SUPERSEDES", sourceLabel: "Adopt C", targetLabel: "Reject B" };
  expect([said(undefined), said(null), said({ edges: [] } as unknown as GraphView), said({ edges: [edge] } as unknown as GraphView)])
    .toEqual(["Checking…", "Passed when recorded", "Passed", "Passed, later replaced"]);
});
