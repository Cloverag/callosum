/** A stand-in for the API: one record of everything, in the wire shapes, with switches for how it fails. */

import type { AuthContext } from "../src/lib/auth";
import { forgetReads } from "../src/lib/http";

const T = "2026-07-01T09:00:00Z";
const W = "00000000-0000-0000-0000-000000000001";
const base = { workspace_id: W, version: 1, created_at: T, updated_at: T };
// By the clock, so a run near midnight does not end a meeting before it starts.
const tomorrowAt = (hour: number) => {
  const day = new Date(Date.now() + 86_400_000);
  day.setHours(hour, 0, 0, 0);
  return day.toISOString();
};

const document = (id: string, title: string) => ({
  id, title, doc_type: "memo", source_uri: null, sensitivity: 1, authored_at: null, ingested_at: T, revision: 1, superseded_by_id: null, extraction: "done",
});
const deck = document("d1", "Board deck");
const memo = document("d2", "CFO memo");
const packItem = { id: "i1", board_pack_id: "p1", document_id: "d1", agenda_item_id: null, position: 1, note: null, created_at: T, workspace_id: W };

const suggestion = (id: string, kind: string, more: object) => ({
  id, note_id: "k1", kind, person: null, stance: null, start_char: 0, end_char: 9, status: "pending", final_text: null,
  reason: null, decided_by: null, decided_at: null, result_id: null, ...more,
});

const RECORDS: Record<string, unknown> = {
  "/api/meetings": [
    { ...base, id: "m1", title: "Q3 board", status: "scheduled", scheduled_start: tomorrowAt(10), scheduled_end: tomorrowAt(11), location: "Zoom", created_by: null },
    { ...base, id: "m2", title: "Undated draft", status: "draft", scheduled_start: null, scheduled_end: null, location: null, created_by: null },
  ],
  "/api/meetings/m1/material": { documents: [deck, memo], withheld: 1 },
  "/api/meetings/m1/attendees": [
    { id: "t1", meeting_id: "m1", board_member_id: null, name: "Ana Ito", attendance: "remote", version: 2, recorded_by: "Pat Lee", recorded_at: T },
  ],
  "/api/meetings/m1/attendees/t1/history": {
    source: null,
    corrections: [{ id: "o3", changes: { attendance: { from: "in_person", to: "remote" } }, reason: "She dialled in", corrected_by: "Pat Lee", corrected_at: T }],
  },
  "/api/meetings/m1/pack-review": {
    meeting_id: "m1", pack_id: "p1", pack_version_no: 1, pack_status: "draft", stale: [], stale_withheld: 0,
    assigned_not_in_pack: [{ document_id: "d2", title: "CFO memo" }], assigned_withheld: 0, agenda_without_document: [], open_commitments: [], open_commitments_withheld: 0, changed_since: null, changed_commitments: [], changed_commitments_withheld: 0,
  },
  "/api/agenda": [{ ...base, id: "a1", meeting_id: "m1", title: "Runway", description: null, position: 1, duration_minutes: 10, presenter: "Pat" }],
  "/api/documents": [deck, memo],
  "/api/documents/d1/text": { text: "Board deck\n\nPat takes\nPlan B.\n\nSAM: Is it cheaper?\n\nPAT: Let us adopt it. We start in March.\n\nThe end." },
  "/api/documents/d1/versions": { revisions: [deck, { ...memo, revision: 2 }], withheld: 0, current_id: "d2" },
  "/api/documents/d1/level-history": { raised: [], written_from: [], withheld: 0 },
  "/api/documents/quarantine": [
    { id: "q1", workspace_id: W, document_id: "d1", document_title: "Board deck", chunk_id: null, source: "Priya", relation: "APPROVED", target: "Plan B", quote: "Maybe later.", confidence: 0.6, reason: "quote_not_found", detail: null, provider: "ollama", extractor_model: "m", created_at: T },
  ],
  "/api/packs": [
    { ...base, id: "p1", meeting_id: "m1", title: "Draft pack", status: "draft", version_no: 1, superseded_by_id: null, published_at: null, items: [packItem], withheld_items: 0 },
    { ...base, id: "p2", meeting_id: "m1", title: "Sent pack", status: "published", version_no: 1, superseded_by_id: null, published_at: T, items: [], withheld_items: 1 },
  ],
  "/api/decisions": [
    {
      ...base, id: "x1", meeting_id: "m1", agenda_item_id: null, title: "Adopt the plan", rationale: "It is cheaper.", status: "proposed", superseded_by_id: null, sensitivity: 0, withheld_stances: 0,
      stances: [{ id: "s1", decision_id: "x1", workspace_id: W, person_name: "Pat Lee", person_note: null, board_member_id: "b1", stance: "SUPPORTED", comment: "Yes.", created_at: T, updated_at: T }],
    },
    { ...base, id: "x2", meeting_id: "m1", agenda_item_id: null, title: "Hire a CFO", rationale: null, status: "approved", superseded_by_id: null, sensitivity: 3, withheld_stances: 1, stances: [] },
  ],
  "/api/decisions/topics": ["Pricing"],
  "/api/decisions/without-work": { items: [], withheld: 0 },
  "/api/commitments/mine": { items: [], reminder_days: 7 },
  "/api/decisions/x1/record": {
    decision: {
      ...base, id: "x1", meeting_id: "m1", agenda_item_id: null, title: "Adopt the plan", rationale: "It is cheaper.", topic: "Pricing", requested_approval: null, owner_board_member_id: null, owner_name: null,
      effective_date: null, settled_at: null, settled_by: null, status: "proposed", superseded_by_id: null, sensitivity: 0, withheld_stances: 0, stances: [],
    },
    meeting_title: "Q3 board", meeting_date: T, replaces: [{ id: "x2", title: "Hire a CFO", status: "approved" }], replaced_by: null, replaced_by_withheld: false,
    evidence: [{ id: "e1", document_id: "d1", document_title: "Board deck", quote: "Let us adopt it.", added_by: "Pat Lee", added_at: T }], evidence_withheld: 1,
    resolutions: [{ id: "r1", title: "Resolved to adopt", status: "draft" }], commitments: [{ id: "c1", title: "Send the forecast", status: "open", owner_name: "Pat Lee", due_date: "2026-01-01" }], commitments_withheld: 0,
    no_work: null,
  },
  "/api/decisions/x1/history": {
    source: { notes_title: "Q3 notes", quote: "Adopt the plan, then.", suggested_text: "Adopt a plan", approved_by: "Pat Lee" },
    corrections: [
      { id: "o1", changes: { title: { from: "Adopt the pan", to: "Adopt the plan" }, rationale: { from: null, to: "It is cheaper." } }, reason: "Typo", corrected_by: "Sam Roy", corrected_at: T },
    ],
  },
  "/api/decisions/x2/history": { source: null, corrections: [] },
  "/api/commitments/c1/history": {
    source: null,
    corrections: [
      { id: "o2", changes: { owner_board_member_id: { from: "gone", to: "b1" }, due_date: { from: "2026-01-01", to: null } }, reason: "Sam left", corrected_by: null, corrected_at: T },
    ],
  },
  "/api/resolutions": [
    {
      ...base, id: "r1", decision_id: "x1", title: "Resolved to adopt", body: "The plan is adopted.", status: "draft", signing_state: "not_applicable",
      version_no: 1, superseded_by_id: null, adopted_at: null,
      votes: [{ id: "v1", resolution_id: "r1", board_member_id: "b1", vote: "for", created_at: T, updated_at: T, workspace_id: W }],
    },
  ],
  "/api/minutes": [{ ...base, id: "n1", meeting_id: "m1", body: "The board met.", status: "draft", version_no: 1, superseded_by_id: null, finalised_at: null }],
  "/api/commitments": [
    {
      ...base, id: "c1", decision_id: "x1", resolution_id: null, owner_board_member_id: "b1", accountable_team: "Finance", title: "Send the forecast", detail: null,
      due_date: "2026-01-01", status: "open", completed_at: null, external_system: null, external_task_id: null, delivery_status: "not_dispatched", delivery_attempts: 0, sensitivity: 3, decision_title: "Adopt the plan", decision_status: "proposed", deliveries: [],
      updates: [{ id: "u1", commitment_id: "c1", note: "Started.", new_status: null, author_board_member_id: "b1", written_by: "Pat Lee", created_at: T, workspace_id: W }],
    },
  ],
  "/api/notes": {
    withheld: 1,
    notes: [
      {
        id: "k1", meeting_id: "m1", document_id: "d3", title: "Q3 notes", sensitivity: 1, consent_note: "Asked at the start.", consent_recorded_by: "Pat Lee",
        created_at: T, status: "failed", unread_parts: 1, corrects_id: null, corrected_by: null, correction_reason: null, corrected_in: null,
        suggestions: [
          suggestion("g1", "decision", { suggested_text: "Launch in March", quote: "We agreed on March." }),
          suggestion("g2", "action", { suggested_text: "Send the budget", quote: "Priya will send the budget.", person: "Priya" }),
          suggestion("g3", "position", { suggested_text: "Against March", quote: "Marcus is against it.", person: "Marcus", stance: "OPPOSED" }),
          suggestion("g4", "decision", { suggested_text: "Sell the van", quote: "Sell the van.", status: "rejected", decided_by: "Pat Lee", decided_at: T }),
        ],
      },
    ],
  },
  "/api/board-members": [{ ...base, id: "b1", principal_id: null, full_name: "Pat Lee", organization: null, role: "director", contact_email: null, voting: "voting", active: true }],
  "/api/membership": [{ principal_id: "p", name: "Pat Lee", role: "founder" }, { principal_id: "p2", name: "Sam Roy", role: "director" }],
  "/api/invitations": [
    { id: "i1", name: "Ada Park", email: "ada@example.com", role: "director", invited_by: "p", created_at: T, expires_at: tomorrowAt(10), problem: null },
    { id: "i2", name: "Old Link", email: "old@example.com", role: "observer", invited_by: "p", created_at: T, expires_at: T, problem: "expired" },
  ],
  "/api/membership/requests": [{ id: "q9", workspace_id: W, principal_id: "p7", role: "investor", status: "pending", requested_by: "p2", decided_by: null, decided_at: null, decision_reason: null }],
  "/api/conflicts": [
    { id: "e1", name_a: "Raj Patel", type_a: "PERSON", name_b: "Rajesh Patel", type_b: "PERSON", similarity: 0.9, quote_a: "a", quote_b: "b", sensitivity: 1, status: "pending", created_at: T },
    { id: "e2", name_a: "Sequoia", type_a: "ORG", name_b: "Sequoia Capital", type_b: "ORG", similarity: 0.8, quote_a: "c", quote_b: "d", sensitivity: 1, status: "pending", created_at: T },
  ],
  "/api/facts": {
    total: 3, withheld: 1, by_document: { d1: 3 },
    facts: [
      { id: "f1", kind: "add_entity", source: "Pat Lee", type: "Person", target: null, attributes: { role: "CFO" }, twins: [], quote: null, in_text: false, line: null, document_id: "d1", document_title: "Board deck", created_at: T },
      { id: "f2", kind: "add_relationship", source: "Pat Lee", type: "ASSIGNED_TO", target: "Plan B", attributes: {}, twins: [], quote: "Pat takes Plan B.", in_text: true, line: null, document_id: "d1", document_title: "Board deck", created_at: T },
    ],
  },
  "/api/graph": {
    documents: [{ id: "d1", title: "Board deck" }],
    entities: [
      { id: "Person:Pat Lee", name: "Pat Lee", type: "Person", document_id: "d1" },
      { id: "Decision:Adopt the plan", name: "Adopt the plan", type: "Decision", document_id: "d1" },
    ],
    relationships: [
      { id: "r0", source: "Person:Pat Lee", target: "Decision:Adopt the plan", type: "APPROVED", quote: "Let us adopt it.", document_id: "d1" },
    ],
    total_entities: 2, total_relationships: 1, withheld_entities: 1, withheld_relationships: 1, truncated: false,
  },
  "/auth/context": { principal_id: "p", name: "Pat Lee", role: "founder", clearance: 4, workspace_id: W, can_edit: true,
    can_edit_self: true, job_title: "CEO", time_zone: null,
    company: { name: "Aster", stage: "seed", industry: null, time_zone: null, board_meets: null, default_sensitivity: null, reminder_days: 7, version: 4 },
  },
};

const EMPTY_GRAPH = {
  documents: [], entities: [], relationships: [],
  total_entities: 0, total_relationships: 0, withheld_entities: 0, withheld_relationships: 0, truncated: false,
};

/** The session `serve` answers with, to start a page as somebody else. */
export const SESSION = RECORDS["/auth/context"] as AuthContext;

/** Every read the pages make, for "nothing loads". The session still does, or there is no page. */
export const EVERYTHING = Object.keys(RECORDS).filter((path) => path !== "/auth/context");

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: "", json: async () => body }) as Response;
const refusal = (status: number) => reply(status, { error: { code: "refused", detail: "The server said no." } });

export type Switches = {
  /** Paths (`"/api/meetings"`) or writes (`"POST /api/meetings"`) that answer 500. */
  fail?: string[];
  /** Paths that never answer. */
  hang?: string[];
  /** Every list is empty. */
  empty?: boolean;
  /** Answers to writes, keyed `"POST /api/meetings"`. A write not named here answers `{}`. */
  writes?: Record<string, unknown>;
};

/** What `/page` answers when everything fits on one: counts, and what is overdue, from the records. */
export function onePage(records: { status?: string; due_date?: string | null }[], url: string) {
  const asked = new URL(url, "http://x").searchParams;
  const open = (r: { status?: string }) => ["open", "in_progress", "blocked"].includes(r.status ?? "");
  const late = records.filter((r) => open(r) && !!r.due_date && r.due_date < (asked.get("today") ?? ""));
  const counts: Record<string, number> = {};
  for (const r of records) if (r.status) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const items = asked.get("overdue_only") ? late : records;
  return { items: items.slice(0, Number(asked.get("limit"))), total: items.length, counts, overdue: late.length, next: null };
}

export function serve({ fail = [], hang = [], empty = false, writes = {} }: Switches = {}) {
  const server = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const asked = String(input).split("?")[0];
    // A list's pages are its records, all on one page; one document is one of the list.
    const paged = /^\/api\/(decisions|commitments|documents|documents\/quarantine)\/page$/.exec(asked)?.[1];
    const path = paged ? `/api/${paged}` : asked;
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      const write = `${method} ${path}`;
      return fail.includes(write) ? refusal(500) : reply(200, writes[write] ?? {});
    }
    if (hang.includes(path)) return new Promise<Response>(() => {});
    if (fail.includes(path)) return refusal(500);
    const pack = (RECORDS["/api/packs"] as { id: string }[]).find((p) => path === `/api/packs/${p.id}`);
    const meeting = (RECORDS["/api/meetings"] as { id: string }[]).find((m) => path === `/api/meetings/${m.id}`);
    const document = (RECORDS["/api/documents"] as { id: string }[]).find((d) => path === `/api/documents/${d.id}`);
    const record = pack ?? meeting ?? document ?? RECORDS[path];
    if (record === undefined) return refusal(404);
    if (empty && path === "/api/graph") return reply(200, EMPTY_GRAPH);
    if (empty && path === "/api/facts") return reply(200, { facts: [], total: 0, withheld: 0, by_document: {} });
    if (empty && path === "/api/notes") return reply(200, { notes: [], withheld: 0 });
    let found = empty && Array.isArray(record) ? [] : record;
    const taken = new URL(String(input), "http://x").searchParams.get("meeting_id");
    if (path === "/api/commitments" && taken && Array.isArray(found)) {
      const theirs = (RECORDS["/api/decisions"] as { id: string; meeting_id: string }[]).filter((d) => d.meeting_id === taken).map((d) => d.id);
      found = (found as { decision_id: string }[]).filter((c) => theirs.includes(c.decision_id));
    }
    return reply(200, paged ? onePage(found as { status?: string; due_date?: string }[], String(input)) : found);
  });
  forgetReads(); // one that hangs in one test must not be waited for in the next
  global.fetch = server as unknown as typeof fetch;
  return server;
}

/** jsdom has no `matchMedia` and cannot scroll. The shell asks for both. */
export function stubBrowser(matches: (query: string) => boolean = () => false) {
  window.matchMedia = ((query: string) => ({
    matches: matches(query), media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => {};
}
