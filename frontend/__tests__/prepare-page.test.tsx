import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PreparePage from "../src/app/prepare/page";
import { agendaApi } from "../src/lib/agenda";
import { commitmentsApi } from "../src/lib/commitments";
import { decisionsApi } from "../src/lib/decisions";
import { meetingsApi } from "../src/lib/meetings";
import { packsApi } from "../src/lib/packs";

/** Accepting a suggestion links the agenda item to its source (#110). */

const commitment = (id: string) => ({ id, title: "Review Budget", status: "open", due_date: null });

it("sends the source, not the reason, and suppresses only the commitment that was added", async () => {
  jest.spyOn(meetingsApi, "list").mockResolvedValue([
    { id: "m-1", title: "Q4", status: "draft", scheduled_start: null },
  ] as never);
  jest.spyOn(commitmentsApi, "brief").mockResolvedValue([commitment("c-1"), commitment("c-2")] as never);
  jest.spyOn(decisionsApi, "brief").mockResolvedValue([]);
  jest.spyOn(packsApi, "list").mockResolvedValue([]);
  jest.spyOn(agendaApi, "list").mockResolvedValue([]);
  const create = jest.spyOn(agendaApi, "create").mockImplementation(
    async (input) =>
      ({ id: "a-1", position: 1, version: 1, duration_minutes: null, presenter: null, ...input }) as never,
  );

  render(<PreparePage />);
  const add = await screen.findAllByText("Add to agenda");
  expect(add).toHaveLength(2);
  fireEvent.click(add[0]);

  await waitFor(() => expect(screen.getAllByText("Add to agenda")).toHaveLength(1));
  expect(create).toHaveBeenCalledWith({
    meeting_id: "m-1",
    title: "Review Budget",
    source_commitment_id: "c-1",
    source_decision_id: null,
  });

  // The row stays and says where it went, and focus is not lost with the button.
  await waitFor(() => expect(screen.getByRole("link", { name: "On the agenda" })).toHaveFocus());

  const agenda = within(screen.getByRole("list", { name: "Agenda" }));
  expect(agenda.getByText("Open commitment, not yet complete.")).toBeInTheDocument();
  expect(agenda.getByRole("link", { name: "Review Budget" })).toHaveAttribute("href", "/commitments#c-1");
});

it("asks for what needs no meeting before the meetings are there", () => {
  jest.spyOn(meetingsApi, "list").mockReturnValue(new Promise(() => {}));
  const reads = [jest.spyOn(commitmentsApi, "brief"), jest.spyOn(decisionsApi, "brief")].map((r) => r.mockReset().mockResolvedValue([]));
  render(<PreparePage />);
  for (const read of reads) expect(read).toHaveBeenCalledTimes(1);
});
