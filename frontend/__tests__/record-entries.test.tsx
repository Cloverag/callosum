import { render, screen } from "@testing-library/react";

import { CommitmentCard } from "../src/app/commitments/commitment-card";
import { DecisionCard } from "../src/app/decisions/decision-card";
import { ResolutionCard } from "../src/app/resolutions/resolution-card";
import type { BoardMember } from "../src/lib/board-members";
import type { Commitment } from "../src/lib/commitments";
import type { Decision } from "../src/lib/decisions";
import type { Resolution } from "../src/lib/resolutions";

/** What an entry says in one line has to match the record it stands for. */

const at = "2026-07-01T09:00:00Z";
const members = [{ id: "b1", full_name: "Pat Lee" }, { id: "b2", full_name: "Sam Roy" }] as BoardMember[];

it("a decision counts who was for and against, says what is withheld, and marks no comment as proved", () => {
  const stance = (id: string, person_name: string, side: string, comment: string | null) => ({ id, person_name, stance: side, comment });
  const decision = {
    id: "x", title: "Hire", status: "approved", sensitivity: 0, superseded_by_id: null, withheld_stances: 1,
    stances: [
      stance("1", "Pat Lee", "APPROVED", "Do it."), stance("2", "Sam Roy", "SUPPORTED", null),
      stance("3", "Ana Ito", "OPPOSED", "Too soon."), stance("4", "Bo Lind", "REQUESTED", null),
    ],
  } as unknown as Decision;
  render(<DecisionCard decision={decision} all={[decision]} memory={null} />);
  expect(screen.getByText("2 for, 1 against, 1 asked for changes, 1 more above your clearance")).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "PL“Do it.”Pat LeeApproved", "SRSam RoySupported", "AI“Too soon.”Ana ItoOpposed", "BLBo LindRequested changes",
  ]);
  expect(document.querySelector(".mark-found")).toBeNull();
});

it("a resolution names each voter beside the count", () => {
  const vote = (id: string, board_member_id: string, cast: string) => ({ id, board_member_id, vote: cast });
  const resolution = {
    id: "r", title: "Hire", body: "We hire.", status: "adopted", version_no: 1, superseded_by_id: null, adopted_at: at, created_at: at,
    votes: [vote("1", "b1", "against"), vote("2", "b2", "abstain"), vote("3", "gone", "against")],
  } as unknown as Resolution;
  render(<ResolutionCard resolution={resolution} all={[resolution]} members={members} />);
  expect(screen.getAllByRole("term").map((t) => [t.textContent, t.nextSibling?.textContent])).toEqual([
    ["2 against", "Pat Lee, Director not in the visible directory"], ["1 abstained", "Sam Roy"],
  ]);
  expect(screen.getByText(/differs from a simple majority/)).toBeInTheDocument();
});

it("a commitment opens with its latest update and keeps the earlier ones", () => {
  const update = (id: string, note: string, new_status: string | null) => ({ id, note, new_status, author_board_member_id: "b1", created_at: at });
  const commitment = {
    id: "c", title: "Send it", owner_board_member_id: "b2", accountable_team: null, detail: null, due_date: "2026-07-01", status: "blocked", completed_at: null, sensitivity: 0,
    updates: [update("1", "Started.", "in_progress"), update("2", "Stuck.", "blocked")],
  } as unknown as Commitment;
  render(<CommitmentCard commitment={commitment} members={members} today="2026-07-02" />);
  expect(screen.getByText("Overdue")).toBeInTheDocument();
  expect(screen.getByText("Stuck.").closest("details")).toBeNull();
  expect(screen.getByText("Jul 1, 2026, Pat Lee, moved to blocked")).toBeInTheDocument();
  expect(screen.getByText("Started.").closest("details")).toHaveTextContent("1 earlier update");
});
