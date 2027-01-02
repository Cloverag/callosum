import type { ComponentType } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { SessionGate } from "../src/components/session-gate";
import CalendarPage from "../src/app/calendar/page";
import DocumentsPage from "../src/app/documents/page";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import CommitmentsPage from "../src/app/commitments/page";
import DecisionsPage from "../src/app/decisions/page";
import FactsPage from "../src/app/facts/page";
import PacksPage from "../src/app/packs/page";
import PreparePage from "../src/app/prepare/page";
import { onePage } from "../test-support/server";

/** Members the server would refuse must not be offered the control; editors must keep it. */

const NOW = new Date().toISOString();
const MEETING = { id: "m1", title: "Q3 board", status: "scheduled", scheduled_start: NOW, scheduled_end: NOW, version: 1 };
const pack = (id: string, title: string, status: string) => ({
  id, title, status, meeting_id: "m1", version_no: 1, version: 1, items: [], withheld_items: 0,
  superseded_by_id: null, published_at: null, created_at: NOW,
});
const DATA: Record<string, unknown> = {
  "/api/meetings": [MEETING],
  "/api/documents": [{ id: "d1", title: "Q3 transcript", doc_type: "transcript", sensitivity: 1, ingested_at: NOW, revision: 1, superseded_by_id: null, extraction: "failed" }],
  "/api/facts": { total: 1, withheld: 0, by_document: { d1: 1 }, facts: [{ id: "f1", kind: "add_relationship", twins: [], source: "Raj", type: "OWNS", target: "Pricing", attributes: {}, quote: "Raj leads it", document_id: "d1", document_title: "Q3 transcript", created_at: NOW }] },
  "/api/commitments": [{ id: "k1", decision_id: "x1", owner_board_member_id: "b1", title: "Send the forecast", detail: null, due_date: null, status: "open", version: 1, updates: [], deliveries: [], sensitivity: 0, created_at: NOW }],
  "/api/packs": [pack("p1", "Draft pack", "draft"), pack("p2", "Sent pack", "published")],
  "/api/conflicts": [{ id: "c1", name_a: "Raj Patel", type_a: "PERSON", name_b: "Rajesh Patel", type_b: "PERSON", similarity: 0.9, quote_a: "a", quote_b: "b", sensitivity: 1, status: "pending", created_at: NOW }],
  "/api/agenda": [{ id: "a1", meeting_id: "m1", title: "Runway", position: 1, duration_minutes: 10, presenter: null, version: 1 }],
  "/api/decisions": [{ id: "x1", meeting_id: "m1", title: "Adopt the plan", status: "proposed", stances: [], created_at: NOW }],
};

function open(Page: ComponentType, can_edit: boolean | undefined) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const path = String(input).split("?")[0];
    const body = path === "/auth/context"
      ? { principal_id: "p", name: "Pat", role: "member", clearance: 1, workspace_id: "w", can_edit }
      : path.endsWith("/page") ? onePage((DATA[path.replace(/\/page$/, "")] ?? []) as [], String(input))
      : DATA[path] ?? [];
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  render(<SessionGate><Page /></SessionGate>);
}

const PAGES: [string, ComponentType, string, (string | RegExp)[]][] = [
  ["documents", DocumentsPage, "Q3 transcript", ["Add a document", /^New version/, "Read again"]],
  ["duplicate names", EntityConflictsPage, "Raj Patel", [/^Same: merge them/, /^Different: keep both/]],
  ["facts", FactsPage, "Raj leads it", [/^Approve/, /^Reject/]],
  ["decisions", DecisionsPage, "Adopt the plan", [/^Record outcome/, /^Correct/, "Add decision"]],
  ["commitments", CommitmentsPage, "Send the forecast", [/^Record update/, /^Correct/, "Add commitment"]],
  ["packs", PacksPage, "Draft pack", ["New pack", "Edit pack", "New version"]],
  ["prepare", PreparePage, "Runway", [/^Move/, /^Edit/, /^Remove/, /^Add to agenda/, "Add item"]],
  ["calendar", CalendarPage, "Q3 board", ["New meeting"]],
];

describe.each(PAGES)("%s", (_name, Page, loaded, controls) => {
  it("hides its edit controls from a read-only member", async () => {
    open(Page, false);
    await screen.findAllByText(new RegExp(loaded));
    for (const name of controls) expect(screen.queryAllByRole("button", { name })).toHaveLength(0);
  });

  // `undefined` is a server older than the field: it still refuses, so nothing is hidden.
  it.each([true, undefined])("keeps them when can_edit is %s", async (canEdit) => {
    open(Page, canEdit);
    for (const name of controls) expect(await screen.findAllByRole("button", { name })).not.toHaveLength(0);
  });
});

it.each([[true, 1], [false, 0]])("calendar: with can_edit %s, a meeting's Edit and the Enter shortcut follow", async (canEdit, n) => {
  open(CalendarPage, canEdit);
  const chip = (await screen.findAllByRole("button", { name: /Q3 board/ }))[0];
  fireEvent.keyDown(chip.closest("[data-daykey]")!, { key: "Enter" });
  expect(screen.queryAllByRole("dialog")).toHaveLength(n);
  if (canEdit) return;
  fireEvent.click(chip);
  await screen.findByRole("dialog");
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});
