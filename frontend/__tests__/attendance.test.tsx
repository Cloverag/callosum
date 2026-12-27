import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import { Attendance, wasHeld } from "../src/app/meetings/[id]/attendance";
import type { Meeting } from "../src/lib/meetings";

/** Who was there (FR-LIVE-04). A person says so for each one, and a correction needs a reason. */

jest.mock("next/navigation", () => ({ usePathname: () => "/meetings/m1", useRouter: () => ({ push: jest.fn() }) }));

const URL = "/api/meetings/m1/attendees";
const sent = (server: jest.Mock, method: string) =>
  server.mock.calls.filter(([, init]) => init?.method === method).map(([url, init]) => [String(url), JSON.parse(init.body)]);

it("puts nobody down as present, and records what one click says", async () => {
  const server = serve({ writes: { [`POST ${URL}`]: {} } }) as jest.Mock;
  render(<Attendance meetingId="m1" />);
  const pat = within(await screen.findByRole("group", { name: "Was Pat Lee there?" }));
  expect(pat.getAllByRole("button").map((b) => b.textContent)).toEqual(["In the room", "Online", "Absent"]);
  fireEvent.click(pat.getByRole("button", { name: "Absent" }));
  expect(await screen.findByText("Pat Lee: absent.")).toBeInTheDocument();
  expect(sent(server, "POST")).toEqual([[URL, { board_member_id: "b1", attendance: "absent" }]]);
});

it("adds a guest by name", async () => {
  const server = serve({ writes: { [`POST ${URL}`]: {} } }) as jest.Mock;
  render(<Attendance meetingId="m1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a guest" }));
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.change(screen.getByLabelText("Guest’s name"), { target: { value: "Lena Fox" } });
  expect(save).toBeDisabled(); // nobody has said whether they came
  fireEvent.change(screen.getByLabelText("Were they there?"), { target: { value: "in_person" } });
  fireEvent.click(save);
  await waitFor(() => expect(sent(server, "POST")).toEqual([[URL, { guest_name: "Lena Fox", attendance: "in_person" }]]));
});

it("adds someone who has left the board since, without asking about them", async () => {
  const server = serve({ writes: { [`POST ${URL}`]: {} } }) as jest.Mock;
  const ordinary = server.getMockImplementation()!;
  const [pat] = (await (await fetch("/api/board-members?active=all")).json()) as object[];
  server.mockImplementation(async (input, init) =>
    String(input) === "/api/board-members?active=all"
      ? { ok: true, status: 200, json: async () => [pat, { ...pat, id: "b7", full_name: "Lou Gray", active: false }] }
      : ordinary(input, init));
  render(<Attendance meetingId="m1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a former member" }));
  expect(screen.queryByRole("group", { name: "Was Lou Gray there?" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Former member"), { target: { value: "b7" } });
  fireEvent.change(screen.getByLabelText("Were they there?"), { target: { value: "in_person" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent(server, "POST")).toEqual([[URL, { board_member_id: "b7", attendance: "in_person" }]]));
});

it("corrects an entry with a reason, sends only what moved, and shows what it said before", async () => {
  const server = serve({ writes: { [`PATCH ${URL}/t1`]: {} } }) as jest.Mock;
  render(<Attendance meetingId="m1" />);
  fireEvent.click(await screen.findByRole("button", { name: "History: Ana Ito" }));
  expect(await screen.findByText(/changed from “In the room” to “Online”/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Correct: Ana Ito" }));
  fireEvent.change(screen.getByLabelText("Were they there?"), { target: { value: "absent" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Why are you changing it?"), { target: { value: "Her line dropped" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent(server, "PATCH")).toEqual([
    [`${URL}/t1`, { expected_version: 2, attendance: "absent", reason: "Her line dropped" }],
  ]));
});

it("lets a reader see who is not accounted for, and change nothing", async () => {
  const server = serve() as jest.Mock;
  const ordinary = server.getMockImplementation()!;
  server.mockImplementation(async (input, init) =>
    String(input) === "/auth/context"
      ? { ok: true, status: 200, json: async () => ({ principal_id: "p", name: "Pat", role: "investor", clearance: 1, workspace_id: "w", can_edit: false }) }
      : ordinary(input, init));
  render(<SessionGate><Attendance meetingId="m1" /></SessionGate>);
  expect(await screen.findByText("Not recorded: Pat Lee.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Correct|Absent|guest/ })).toBeNull();
});

it("asks only about a meeting that has begun", () => {
  const at = (status: string, hours: number | null) =>
    wasHeld({ status, scheduled_start: hours === null ? null : new Date(Date.now() + hours * 3_600_000).toISOString() } as Meeting);
  expect([at("draft", null), at("cancelled", -5), at("scheduled", 5)]).toEqual([false, false, false]);
  expect([at("scheduled", -5), at("in_progress", 5), at("completed", null)]).toEqual([true, true, true]);
});
