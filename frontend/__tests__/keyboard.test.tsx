import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PAGES } from "../src/lib/pages";
import type { ComponentType } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { serve, stubBrowser } from "../test-support/server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import CalendarPage from "../src/app/calendar/page";
import DocumentsPage from "../src/app/documents/page";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import PacksPage from "../src/app/packs/page";
import SettingsPage from "../src/app/settings/page";

/**
 * The primary flows, without a pointer.
 *
 * jsdom does not turn Enter into a click the way a browser does for a native control, so
 * `press` insists that the control IS native and focusable, and then does what Enter would.
 */

jest.mock("next/navigation", () => ({ usePathname: () => "/packs", useRouter: () => ({ push: jest.fn() }) }));

beforeEach(() => {
  stubBrowser();
  serve();
});

function press(control: HTMLElement) {
  expect(control.matches("button:not(:disabled), a[href], summary")).toBe(true);
  act(() => control.focus());
  expect(control).toHaveFocus();
  fireEvent.click(control);
}

const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
const button = async (name: string | RegExp) => (await screen.findAllByRole("button", { name }))[0];
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

async function dialogHoldingFocus() {
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  return dialog;
}

function shell(Page: ComponentType) {
  render(<SessionGate><AppShell><Page /></AppShell></SessionGate>);
}

describe("navigation", () => {
  const linksIn = async (name: string) => within(await screen.findByRole("navigation", { name })).getAllByRole("link");
  const hrefs = (links: HTMLElement[]) => links.map((a) => a.getAttribute("href"));

  it("reaches every page by link, in reading order, and marks the current one", async () => {
    shell(SettingsPage);
    const menu = await linksIn("Workspace");
    const tabs = await linksIn("Meetings");
    expect(hrefs(menu)).toEqual(["/dashboard", "/meetings", "/decisions", "/commitments", "/memory", "/people", "/settings"]);
    expect(hrefs(tabs)).toEqual(["/meetings", "/calendar", "/prepare", "/packs", "/notes", "/minutes"]);
    for (const link of [...menu, ...tabs]) expect(link.tabIndex).toBe(0);
    expect(menu.filter((a) => a.hasAttribute("aria-current")).map((a) => a.textContent)).toEqual(["Meetings"]);
    expect(tabs.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual(["Board packs"]);
  });

  it("gives every page of the app a way to reach it", () => {
    const app = join(__dirname, "../src/app");
    const pages = readdirSync(app, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(app, d.name, "page.tsx"))).map((d) => `/${d.name}`);
    // The public demo has its own address, an invitation is opened from its link, and the privacy notice is linked from Settings and the sign-in page.
    expect(PAGES.map((p) => p.href).sort()).toEqual(pages.filter((p) => !["/demo", "/join", "/privacy"].includes(p)).sort());
  });

  it("mobile: the drawer takes focus, Escape closes it, and focus goes back to the menu button", async () => {
    shell(SettingsPage);
    const menu = await button("Open navigation");
    press(menu);
    const drawer = await dialogHoldingFocus();
    expect(within(drawer).getAllByRole("link")).toHaveLength(7);
    escape();
    await closed();
    await waitFor(() => expect(menu).toHaveFocus());
  });

  it("mobile: following a link closes the drawer", async () => {
    shell(SettingsPage);
    press(await button("Open navigation"));
    const link = within(await dialogHoldingFocus()).getByRole("link", { name: "Meetings" });
    link.addEventListener("click", (e) => e.preventDefault()); // jsdom cannot navigate
    press(link);
    await closed();
  });
});

describe("dialogs take focus and give it back to the control that opened them", () => {
  const OPENERS: [string, ComponentType, string | RegExp][] = [
    ["new meeting", CalendarPage, "New meeting"],
    ["meeting detail", CalendarPage, /Q3 board/],
    ["add a document", DocumentsPage, "Add a document"],
    ["revise", DocumentsPage, /^New version: /],
    ["new pack", PacksPage, "New pack"],
    ["new pack version", PacksPage, "New version"],
    ["pack builder", PacksPage, "Edit pack"],
  ];

  it.each(OPENERS)("%s", async (_name, Page, name) => {
    render(<Page />);
    if (Page === PacksPage) await screen.findByText("Draft pack");
    const opener = await button(name);
    press(opener);
    await dialogHoldingFocus();
    escape();
    await closed();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("the close button does the same as Escape", async () => {
    render(<DocumentsPage />);
    const opener = await button("Add a document");
    press(opener);
    press(within(await dialogHoldingFocus()).getByRole("button", { name: "Close" }));
    await closed();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("submitting: the dialog closes and focus goes back", async () => {
    render(<CalendarPage />);
    const opener = await button("New meeting");
    press(opener);
    const dialog = await dialogHoldingFocus();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Offsite" } });
    fireEvent.submit(within(dialog).getByLabelText("Title").closest("form")!); // what Enter in a field does
    await closed();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("submitting a pack: focus moves into the builder that opens next", async () => {
    serve({ writes: { "POST /api/packs": { id: "p1", meeting_id: "m1", title: "Draft pack", status: "draft", version_no: 1, version: 1, items: [], withheld_items: 0, superseded_by_id: null, published_at: null, created_at: "2026-07-01T09:00:00Z" } } });
    render(<PacksPage />);
    await screen.findByText("Draft pack");
    press(await button("New pack"));
    const form = within(await dialogHoldingFocus());
    fireEvent.change(form.getByLabelText("Meeting"), { target: { value: "m2" } }); // the one without a pack
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Draft pack" } });
    press(form.getByRole("button", { name: "Create pack" }));
    await screen.findByText("Before you publish");
    await dialogHoldingFocus();
  });

  it("editing from the detail: focus is not lost when one dialog replaces the other", async () => {
    render(<CalendarPage />);
    press(await button(/Q3 board/));
    press(await button("Edit"));
    await screen.findByLabelText("Title");
    await dialogHoldingFocus();
    escape();
    await closed();
    await waitFor(() => expect(document.body).not.toHaveFocus());
  });
});

describe("the calendar grid", () => {
  it("has one tab stop, moves by arrow, and Enter opens a form that gives focus back to the day", async () => {
    render(<CalendarPage />);
    await button(/Q3 board/);
    const stops = () => [...document.querySelectorAll<HTMLElement>("[data-daykey]")].filter((c) => c.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    const first = stops()[0];
    act(() => first.focus());
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    await waitFor(() => expect(stops()[0]).toHaveFocus());
    const day = stops()[0];
    expect(day).not.toBe(first);

    fireEvent.keyDown(day, { key: "Enter" });
    await dialogHoldingFocus();
    escape();
    await closed();
    await waitFor(() => expect(stops()[0]).toHaveFocus());
  });
});

describe("tabs and disclosures", () => {
  it("documents: one tab stop, arrows move, Enter shows the panel it names", async () => {
    render(<DocumentsPage />);
    await screen.findByText("CFO memo");
    const [documents, leftOut] = screen.getAllByRole("tab");
    expect([documents.tabIndex, leftOut.tabIndex]).toEqual([0, -1]);
    act(() => documents.focus());
    fireEvent.keyDown(documents, { key: "ArrowRight" });
    await waitFor(() => expect(leftOut).toHaveFocus());
    press(leftOut);
    expect(await screen.findByRole("tabpanel", { name: /Left out/ })).toHaveTextContent("Maybe later.");
    expect(leftOut).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    [/^History/, DocumentsPage],
  ] as [RegExp, ComponentType][])("%s says whether it is open", async (name, Page) => {
    render(<Page />);
    const toggle = await button(name);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    press(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await act(async () => {});
  });
});

it("duplicate names: when a pair goes, focus stays in the queue and the result is announced", async () => {
  render(<EntityConflictsPage />);
  press(await button(/^Same: merge them/));
  await waitFor(() => expect(screen.getByRole("region", { name: "Names to settle" })).toHaveFocus());
  expect(screen.getByText("Names merged.").closest("[aria-live=polite]")).not.toBeNull();
});
