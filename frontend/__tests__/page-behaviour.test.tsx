import type { ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve } from "../test-support/server";
import { SessionGate } from "../src/components/session-gate";
import { Dialog } from "../src/components/ui/dialog";
import CommitmentsPage from "../src/app/commitments/page";
import DashboardPage from "../src/app/dashboard/page";
import DecisionsPage from "../src/app/decisions/page";
import MeetingsPage from "../src/app/meetings/page";
import MinutesPage from "../src/app/minutes/page";
import PacksPage from "../src/app/packs/page";
import PreparePage from "../src/app/prepare/page";
import ResolutionsPage from "../src/app/resolutions/page";

/** Faults found by using the app, each held here so it stays fixed. */

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: jest.fn() }) }));

const LISTS: [string, ComponentType][] = [
  ["commitments", CommitmentsPage], ["decisions", DecisionsPage], ["minutes", MinutesPage], ["packs", PacksPage], ["resolutions", ResolutionsPage],
];

it.each(LISTS)("%s: a failed load counts nothing, and can be tried again", async (name, Page) => {
  serve({ fail: [`/api/${name}`] });
  render(<Page />);
  const alert = await screen.findByRole("alert");
  expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/[a-z]\s?0(?!\d)/i);
});

it("prepare: with no meeting it says so, and stops loading", async () => {
  serve({ empty: true });
  render(<PreparePage />);
  expect(await screen.findByText("No meeting to prepare yet.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "calendar" })).toHaveAttribute("href", "/calendar");
});

it("dashboard: overdue work and waiting facts are said first", async () => {
  serve();
  render(<DashboardPage />);
  expect(await screen.findByText(/1 overdue commitment/)).toHaveTextContent("3 facts to approve");
  expect(screen.getByRole("link", { name: /Chase overdue commitments/ })).toHaveTextContent("1");
});

it("decisions: the date is when the board met, not when it was typed in", async () => {
  serve();
  render(<DecisionsPage />);
  const card = within((await screen.findByText("Hire a CFO")).closest("[id]") as HTMLElement);
  const met = new Date(Date.now() + 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  expect(card.getByText("Q3 board")).toBeInTheDocument();
  expect(card.getByText(met)).toBeInTheDocument();
  expect(card.queryByText(/Jul 1, 2026/)).not.toBeInTheDocument();
});

it("meetings: a long name wraps and is not cut short", async () => {
  serve();
  render(<MeetingsPage />);
  const link = await screen.findByRole("link", { name: "Q3 board" });
  expect(link.className).toMatch(/break-words/);
  expect(link.className).not.toMatch(/(^|\s)truncate/);
});

describe("a form keeps what was typed", () => {
  const open = (onClose = jest.fn(), props = {}) => {
    render(<Dialog open onClose={onClose} title="Add" {...props} footer={<button>Save</button>}><input aria-label="Name" /></Dialog>);
    return onClose;
  };
  const escape = () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

  it("asks before Escape throws it away", async () => {
    const onClose = open();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Long text" } });
    escape();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Name")).toHaveValue("Long text");
    escape();
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once when nothing was typed", () => {
    const untouched = open();
    escape();
    expect(untouched).toHaveBeenCalled();
  });

  it("closes at once when every change is already saved", () => {
    const saved = open(jest.fn(), { savesAsYouGo: true });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    escape();
    expect(saved).toHaveBeenCalled();
  });
});

it("a session the server already read is not asked for again", async () => {
  const api = serve();
  render(
    <SessionGate initial={{ principal_id: "p", name: "Pat Lee", role: "founder", clearance: 4, workspace_id: "w" }}>
      <p>The page</p>
    </SessionGate>,
  );
  expect(screen.getByText("The page")).toBeInTheDocument();
  await waitFor(() => expect(api.mock.calls.filter(([url]) => String(url).includes("/auth/context"))).toHaveLength(0));
});
