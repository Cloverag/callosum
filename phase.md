# Meridian / Callosum — Phases & Status

Where the project is, at a glance. Detail lives in [ROADMAP.md](./ROADMAP.md), the release notes under `docs/releases/`, and the review records under `docs/reviews/`.

Legend: ✅ done/frozen · 🟩 in progress · ⬜ not started

## Current snapshot — figures and status of 2027-01-02

The dated tables later in this file are **records of the date they name**. They are not
live counts. Measured on `master` at `ff1ea9f`, after P7, P8 and P8.5 landed;
CI run 53298145451. The previous snapshot was `72ab9e3` (2026-12-22): 1218 backend tests,
371 frontend tests, 83 operations.

| | |
|---|---|
| Product track | **6 / 13** accepted (P0 to P5). P3 and P5 accepted 2026-12-23: [P3 packet](./docs/reviews/2026-12-23-p3-gate-packet.md), [P5 packet](./docs/reviews/2026-12-22-p5-gate-packet.md). P6 is built and not accepted: the bar for its AI suggestions is not met (two of three runs failed on one item), and a maintainer who did not build it signs. |
| P6.5 | Ready for a first founder, not a counted phase. File upload, invitations, company and personal profiles and the default privacy level are built; usage numbers [wait for both maintainers](./docs/proposals/2026-12-27-p6-5-invitations-and-usage-numbers.md) |
| P7 | Built and merged 2027-01-02 (#350, `0040`), not accepted, a maintainer who did not build it signs the [packet](./docs/reviews/2027-01-02-p7-gate-packet.md): decision page with evidence, search, minutes drafted from the records, reasons and a way back for rejected facts, database locks on settled records |
| P8 | Built and merged 2027-01-02 (#351, `0041`), not accepted, signed the same way ([packet](./docs/reviews/2027-01-02-p8-gate-packet.md)): work or a reason for every passed decision, own work on the dashboard, reminders and tasks a person confirms (off until set up), what changed since the last meeting, `docs/resolution-policy.md` |
| P8.5 | What was found while building P7 and P8, by five deep audits, by trying it with real systems, and by four AI testers in a browser, with what was done: [ROADMAP](./ROADMAP.md) P8.5. Merged 2027-01-02 (#352). Not a counted phase |
| Public demo | [callosum-demo.vercel.app/demo](https://callosum-demo.vercel.app/demo) |
| Backend | gated **1984 passed** / 5 llm-deselected / 0 failed (CI run 53298145451); ungated collection not re-measured at this pin |
| Frontend | **1068** tests, 84 suites, Next **16.5.1**; ESLint runs in CI since #290. Browser test: **26** steps passed in the same run |
| API | **131 operations** / 109 paths / 18 tags (`POST /api/ask` in; `/auth/demo/*` out of schema) |
| Migrations | 45, head `0045_raise_document_level` |
| ADRs | 21 numbered, 001–021, no gaps |
| Commits on `ff1ea9f` | **1007** (`git rev-list --count ff1ea9f`) |
| Gold set | `eval/gold.jsonl` is **52** items; README ablation table is still the **29-item** 2026-07-20 run (#203) |

`/entity-conflicts` is no longer mock-backed. `graph` and `assistant` read `GET /api/graph`
and `POST /api/ask` since 2026-12-23 (#100); the paragraph below is history.

**The snapshot's restricted row is gone, not blanked.** This branch originally emptied the
confidential quote and kept the row; #223 merged the stronger fix and removed the node and
the edge outright, on the argument that a filter cannot un-ship a row — the row's own
`document` field still named `compensation_review_CONFIDENTIAL`. #223 also removed
`/memory`'s founder/investor switch, so the page no longer depicts a clearance check it
cannot perform. It is still not `retrieve.ask`.

## Research track — ✅ CLOSED & FROZEN

- R0–R13 accepted (14/14). Baseline frozen at tag **`eval-baseline-v3`** (code + M12–M16 corpus + gold + eval CSVs), immutable.
- Core thesis: **verified knowledge-graph construction** — no edge exists unless its verbatim evidence quote is located in the source; rejects are quarantined, not dropped.
- Deterministic metric = graph-fact recall / gold-seeded 2-hop traversal (answer text is not deterministic under hosted LLMs).

## Product P1 — Multi-tenancy — ✅ COMPLETE

- `workspace_id` across Postgres (RLS ENABLE+FORCE, non-superuser app role) and Neo4j (entity-partitioned MERGE identity + scoped reads via the query gateway).
- Hardening line shipped and re-frozen: `meridian-p1` → `p1.0.1` (conflict-scan tenant scope) → `p1.0.2` (Neo4j query gateway / defect class D-001) → `p1.0.3` (deterministic mechanism eval gate) → `p1.0.4` (workspace-scoped `entity_conflict` unique key) → **`p1.0.5`** (control-plane RLS, composite foreign keys, clearance resolved through `membership`). Published to origin.
- `p1.0.5` also carries the CP5a/CP5b P2 checkpoints: the three migrations only make sense together, so the patch-line name now spans some P2 work.

## Product P2 — Durable product domain — ✅ ACCEPTED (2026-07-29)

Measure-first, one aggregate root per checkpoint (own migration → domain module → tests).

| CP | Aggregate | Migration | Status |
|---|---|---|---|
| CP1 | `Meeting` | `0007_meeting` | ✅ merged (PR #17) |
| CP2 | `AgendaItem` | `0008_agenda_item` | ✅ merged (PR #20) |
| CP3 | `BoardPack` / minutes | `0010_board_pack` | ✅ merged (PR #33) |
| CP4 | `Decision` / `DecisionStance` | `0009_decision` | ✅ merged (PR #22) |
| CP5a | `BoardMember` directory | `0012_board_member` | ✅ merged (PR #42) |
| CP5b | membership wiring + `principal` scoping | `0013_principal_rls` | ✅ merged (PR #43) |
| CP6 | `Resolution` / `ResolutionVote` | `0014_resolution` | ✅ merged (PR #54) |
| CP7 | `Commitment` / `CommitmentUpdate` | `0015_commitment` | ✅ merged (PR #57) |
| CP8 | `AuditEvent` | `0016_audit_event` | ✅ merged (PR #61) |
| CP9 | notification | — | ⏸️ **deferred to P8** — recorded exception, issue #62 |
| CP10 | P2 exit gate (no migration) | — | ✅ **PASSED 2026-07-29** — [acceptance record](./docs/reviews/2026-07-29-p2-acceptance.md) |

- **Nine aggregate roots merged.** Sixteen migrations apply cleanly from an empty volume; the chain is linear.
- **P2 is ACCEPTED.** CP10 passed on 2026-07-29: full-chain downgrade and return, a round trip proved lossless against a fresh build (628 schema facts, identical), and a restore from an empty volume. See the [acceptance record](./docs/reviews/2026-07-29-p2-acceptance.md).
- **CP3 exception — closed.** CP4 took the `0009` slot CP3 had reserved, so CP3 shipped later as `0010`. Both are merged and issue #23 is closed.
- **CP5 was split** into CP5a (directory) and CP5b (membership wiring) when CP5a's review found clearance still being read from the legacy `principal.clearance` column.
- **Released:** `0011`–`0013` are frozen in tag **`meridian-p1.0.5`** (2026-07-28) — 176 passed, mechanism gate byte-identical. Three limitations carried forward; see the [freeze note](./docs/reviews/2026-07-28-meridian-p1.0.5-freeze.md).
- **CP9 deferred to P8** (owner Devguru-codes, issue #62). Nothing in P2 produces a notification — no dispatcher, adapter, scheduler or trigger — so the table would enter the frozen chain designed against zero call sites. P8 owns notification delivery, alongside the retry state CP7 already models on `commitment`. CP10 depends on CP8, not CP9. **Do not close CP9 by adding an empty table.**
- **Test count:** 263 backend (gated, real Postgres) and 121 frontend.
- Deferred: retirement of the frozen-query gateway allowlist (rides the next planned retrieval change).

## Frontend — ⏸️ FROZEN with P3 (maintainer)

**The whole frontend line is on `master`** (merged 2026-07-26, PRs #25 + #27 + #24). The long-lived
`feat/frontend-*` branches are history, not work in progress.

- **Design system (v3 "the pen and the highlighter", 2026-12-26, [#339](https://github.com/Cloverag/callosum/pull/339)):** ink blue is what a person does, violet stays Institutional Memory's, and a highlighter marks only words found in a source. Light, dark, and five colour combinations. See [frontend/DESIGN.md](./frontend/DESIGN.md). The line below is the design it replaced.
- **Design system (v2 "Calm Desk"):** light-first, with a generated dark theme driven by tokens (added 2026-08-09); blue `#2563EB` = action; violet `#6D28D9` reserved for Institutional Memory. Token layer, primitives, white sidebar, persistent collapsible AI rail, elevation + typography ramp, brand mark / icons / favicon. See [frontend/DESIGN.md](./frontend/DESIGN.md).
- **Routes shipped:** dashboard, calendar, meetings, documents, settings, entity-conflicts, `/memory` (knowledge graph + provenance timeline + ontology bars, closes #13), `/decisions` (#37), `/packs` (#46), `/minutes` (#48), `/resolutions` (#60), `/commitments` (CP7 contract).
- **Data honesty is the standing constraint.** Two rounds of fabricated figures were found and removed — repository metadata shown as memory coverage, an invented health %, a contradictory growth series, invented assistant citations, and unwired review-queue counts. Numbers on screen trace to a source or are labelled "not measured". Chart rules live in `frontend/DESIGN.md`.
- **Settled 2026-07-28 — the product frontend is Next.js `frontend/`.** The Vite glassmorphism prototype at `frontendglass/meridian-glass/` is a visual reference only: it does not get wired to the P3 API and no further work goes into it. It stays in the tree for now; removing it is a separate deliberate commit. See [memory.md](./memory.md).
- **Both open items from this list are closed:** `/commitments` shipped against CP7, and `decision_stance` now resolves to the board directory (the stale `board_member_id` "coming in CP5" note is gone). The responsive/mobile AI rail is **not** done — it is deferred with the rest of P3, not pending.
- **2026-12-11 (merged on Devguru's instruction, without the maintainer's frontend OK; each PR carries a note):** the sidebar's 13 flat links are grouped into Dashboard / Prepare / Record / Memory with Settings at the bottom, and the dashboard's memory analytics sit behind one disclosure (#288). Lint restored under TypeScript 7 and added to CI (#290). React Flow 13 (#286: `fitView` padding `"16%"`, `forceColorMode="light"`; `/memory` not checked in a browser) and framer-motion 15 (#271).
- **Live since 2026-12-23 (#100):** `/memory` reads `GET /api/graph` and the assistant rail
  reads `POST /api/ask`, both filtered to the caller's clearance on the server.

## Product P3 — Authenticated API — ✅ ACCEPTED 2026-12-23

**Accepted 2026-12-23 at `4beb403`** — [packet](./docs/reviews/2026-12-23-p3-gate-packet.md). CP-F and CP-G were built in #331.
Accessibility is checked automatically, not audited by a person. The rest of this section is the
record of the 2026-08-01 freeze.

**Frozen 2026-08-01** at `caf650d`, migration head `0017_principal_identity`. Feature work stopped here so the remaining runway to the November target goes to the writeup, diagrams, demo and deployment.

**The product track stays at 3 of 13.** P3 is frozen, *not* accepted: of its three exit criteria, workspace authorization is **met**, draft/approved/withheld is **partial** (failed and loading states are CP-F, deferred), and the keyboard/accessibility smoke checks are **not met** (CP-G, deferred). Counting it as accepted would make the roadmap say something the evidence does not support. Full scoring in the [freeze record](./docs/reviews/2026-08-01-p3-freeze.md).

- **Auth is real.** OIDC against Keycloak (compose service + realm import), an httpOnly signed-cookie session, and workspace selection re-validated against `membership` on every request. The session holds an identity and a choice — never a clearance, role or permission, so revoking a membership takes effect on the *next request* rather than at session expiry.
- **`workspace_id` and `clearance` never come from a request.** Three layers hold that: `meridian/tenancy.py` raises rather than defaulting, `deps.current_principal` is the only path to a `Principal`, and a test walks the OpenAPI schema and fails the build if any endpoint declares either (ADR-013).
- **Nine `lib/*` modules talk to the real API** through `lib/http.ts`: agenda, board members, commitments, decisions, documents, meetings, minutes, packs, resolutions. **At the freeze: 61 API operations** across 44 paths and 10 routers (the nine domain routers plus `auth`; 55 of the 61 operations are the domain routers', 6 are `auth`'s) — the surface has grown since; see the 2026-08-13 re-measurement below. Every write carries `expected_version`; every mismatch is a 409, and the client acts on it rather than reporting it.
- **Three remain local, each a recorded exception, not a pending swap:** `graph` and `assistant` are real-data snapshots deferred to P6 (#100); `insights` was audited tile by tile in CP-E — every figure is traceable to a file in this repo or is `null` with the reason recorded inline.
- **Deferred to P9 (#93):** CP-F failed/loading states, CP-G keyboard + accessibility verification, CP-H exit gate. **Accessibility is designed to WCAG 2.2 AA and never audited** — deferring CP-G defers the verification, not the standard, and any claim must carry that qualifier.
- **Verified at the freeze commit** `caf650d`, against real Postgres and Neo4j: 610 backend passed (gated) · 180 frontend · `tsc --noEmit` clean · build green, 15 routes · mechanism gate 22/22 candidate recall, 21/21 traversal (100% mean), RBAC fail-closed 1/1, `eval/mechanism.csv` **byte-identical**.
- **Re-measured on `master` `7cbfa61` (2026-08-03): 612 backend passed** (0 failed, 5 deselected) · **168 frontend passed**, 10 suites. The frontend count is **176 in 11 suites** on this branch, which adds the header/session tests.
- **The frontend count went DOWN, 180 → 168, and that is not a regression.** All −12 come from the two files rewritten in `9d11390` when the last mocks were swapped: `commitments.test.ts` 23 → 12 cases and `decisions.test.ts` 6 → 5. Mock-shape assertions were replaced by real-contract ones; the suite count is unchanged at 10 and nothing was silently dropped. Recorded because a test count that falls between two documents is exactly the kind of number a reader is right to distrust.
- The mechanism gate was **not** re-run at `7cbfa61`; the byte-identity claim above still belongs to `caf650d`.
- **Not run at the freeze:** a clean-volume migration replay (destructive to the local volume; commands are in the freeze record).

### Re-measured 2026-08-13 — a regression found, and closed the same day

Everything above describes `caf650d` and `7cbfa61` and stays as written; it is the record of
what was true then. This is the current state, measured rather than carried forward.

**The P3 acceptance decision is unchanged.** The product track stays at **3 of 13**, P3 stays
frozen and unaccepted for the reasons in the freeze record. What follows is a *current
verification* result, not a re-scoring of that checkpoint — the 26 failures below are not P3
exit criteria, and nothing here says P3 failed.

| | At the freeze (`caf650d`) | `282380c`, earlier 2026-08-13 | Master `fda0be2`, now |
|---|---|---|---|
| Gated backend | 610 passed | 608 passed, **26 FAILED** | **635 passed, 0 failed** |
| Fast backend | — | 218 passed | **219 passed**, 31 skipped, 5 deselected |
| Frontend | 180 passed | 208 passed, 14 suites | **208 passed, 14 suites** |
| API surface | 61 ops / 44 paths / 10 routers | 69 ops / 52 paths / 12 routers | **69 ops / 52 paths / 12 routers** |
| Migration head | `0017_principal_identity` | `0020_meeting_importance` | **`0021_fix_composite_fk_cascades`** (21) |
| ADRs | 15 | 15 | 15 |  <!-- superseded by the 2026-08-23 block above; kept as the record of that date -->

**Master is green again as of `fda0be2`.** The middle column is kept rather than overwritten,
because a regression that existed for four days and was found by measurement is part of the
record, not an embarrassment to tidy away. What follows describes that column.

- **The gated suite was not clean at `282380c`:** `608 passed, 26 failed`, against a
  `phase.md` that claimed "612 backend passed (0 failed)" — a figure belonging to `7cbfa61`.
- **The 26 predated the frozen-core remediation.** They reproduced identically on master and
  on `fix/frozen-core-and-audit-integrity`; the only difference between those runs was four
  intentionally removed tests (218 → 214 fast, 608 → 604 gated).
- **Fixed in #127, merged 2026-08-13** as `0021_fix_composite_fk_cascades`. Two causes, not
  one: `0019` had dropped `ON DELETE` semantics on several composite foreign keys, **and**
  `_cleanup()` in the resolution and commitment tests never deleted `membership` rows. The
  second cause was not in the issue and would not have been found by reasoning backwards from
  the migration — it was found by reproducing first.
- **Where they fall:** `test_commitments.py` (11), `test_resolutions.py` (11), and one each in
  `test_decisions.py`, `test_principal_identity.py`, `test_meetings_api.py`,
  `test_auth_session.py`. Exceptions: 66 `ForeignKeyViolation`, 6 `AssertionError`, 3
  `NotNullViolation`, the violations occurring on `workspace` deletes.
- **The suspected cause was recorded as a hypothesis and only half of it was right.** #122
  named `0019_composite_tenant_fks` as a suspicion, not a finding: it rewrote 16 foreign keys
  as composite `(id, workspace_id)` keys, of which only 11 carried an explicit `ON DELETE`
  clause, and one of the failures was `test_cascade_delete_on_meeting_deletion`. That half held.
  The other half — the missing `membership` teardowns — was nowhere in the issue. **Recording
  the guess as a guess is what left room to find the part the guess had missed.**
- **CI could not see any of it, and now can.** `.github/workflows/ci.yml` ran
  `pytest -m "not llm" -q` with no `CALLOSUM_RUN_INTEGRATION=1`, so it exercised the fast suite
  only and reported green for four days while 26 gated tests failed (#123). #127 set
  `CALLOSUM_RUN_INTEGRATION: "1"`, and the gated tier now runs on every push. Note the `llm`
  exclusion did not disappear — it moved to `addopts` in `pyproject.toml`, so it is no longer
  visible in the workflow itself.
- **The mechanism baseline is intact.** Clean-room run at `282380c` on 2026-08-13, from empty
  volumes: migrations `0001`→`0020` applied without error (the chain has since grown to `0021`), candidate recall 22/22, gold-seeded
  traversal 21/21 (100% mean), RBAC fail-closed 1/1, and the 30 appended `eval/mechanism.csv`
  rows **byte-identical** to the previous run. This supersedes the note above that the gate had
  not been re-run since `caf650d`.
- **What byte-identical does and does not prove here.** It proves the research baseline did not
  move. It does **not** clear the frozen-core edits that shipped in #113: `acl_grant` has no
  writer anywhere in the repo, so the widened predicate was inert during the run, and
  `evaluate.py` seeds the gold graph positionally, so the changed `workspace_id` parameter fell
  through to its old behaviour. The gate was structurally unable to reach either change.

## Product P4 — Board workspace, members, and source intake — ✅ ACCEPTED (2026-10-08)

**Accepted 2026-10-08 at `7f8a84b`; the product track is 4 of 13** — [packet](./docs/reviews/2026-10-08-p4-gate-packet.md). The 2026-08-24
attempt was refused on #166 (membership not audited); #166's steps landed and #223 closed the
client-bundle leak (#213 C2) before the second attempt. Follow-up from signing: #225. The history
below is kept as written.

| P4 work item | State |
|---|---|
| Members | ✅ shipped early, as P2 CP5a / CP5b |
| Document intake / import | ✅ merged (PR #128) |
| Metadata / sensitivity | ✅ merged (#128) — clearance ladder 0–3; founder-only (4) is eval PR #204, not on `master` |
| Duplicates | ✅ merged (#128) — SHA-256, tenant-scoped by `0022_doc_content_hash_uq` |
| Processing / quarantine state | ✅ merged (#128) — `GET /api/documents/quarantine` |
| Versions | ✅ built (`0024_document_version`, ADR-017) — **not** an exit gate |
| Workspace / meeting assignment | ✅ built (`0025_meeting_document`, ADR-018) — **not** an exit gate |
| Membership grant / revoke | ✅ shipped (#186); non-admin grants need a founder/admin signature from 2026-10-08 (#225) |
| P4 exit gate | ✅ accepted 2026-10-08 at `7f8a84b` — [packet](./docs/reviews/2026-10-08-p4-gate-packet.md) |

**Exit criteria, and where they stand.** The phase exits when "membership is
authorized/audited; document lifecycle is visible; restricted titles, text, quotes, graph
facts, and hints cannot leak." The third is the one recent work moved most: `list_quarantine`
took no `clearance` argument at all, so a quarantine row's quote, proposed graph fact and
document id were readable at any clearance within the workspace (#128). Membership
authorisation was also not re-derived per request on the `prep` router, including its write
(#134). Neither is evidence the gate passes — they are two defects that would have failed it.

- **Source intake was deliberately text-only at P4** (a file can be read into the form since P6.5-A, 2026-12-27). `IntakeDocumentRequest` takes `raw_text`;
  there is no multipart upload. `FEATURES.md` still lists PDF/DOCX/PPTX parsing and OCR as
  future work, so this is scope, not omission — see #140.
- **Recorded gap — CLOSED, and this entry was stale.** Intake applied no sensitivity
  ceiling: a clearance-1 principal could file a sensitivity-3 document. Raised in #128's
  review, decided in #143, shipped in #144 as `SensitivityAboveClearanceError` — a 403 and
  a refusal, never a clamp. `ROADMAP.md` recorded the closure; this file went on describing
  it as live behaviour with no owner. Corrected 2026-08-24 rather than deleted, because a
  gap that was *decided* is worth more as a record than a gap that quietly vanished.
- **Versions shipped 2026-08-23 (ADR-017).** A document is corrected by supersession, never
  by mutation: `superseded_by_id` + `revision` on `document`, `POST /api/documents/{id}/supersede`,
  `GET /api/documents/{id}/versions`, and the revision chain on `/documents`. Three refusals
  hold it: a revision may **never lower** sensitivity (a corrected confidential document filed
  as public would republish its lineage a rung down, and content-hash dedup cannot catch it —
  the bytes differ by construction); a second successor is a 409; and a predecessor above the
  caller's clearance answers **404, not 403**, so supersede is not an existence oracle.
- **Meeting assignment built 2026-08-24 (`0025_meeting_document`).** A document can be
  assigned to a meeting as source material — the step *before* a board pack exists, which is
  where material actually gets gathered. `POST`/`GET`/`DELETE` on
  `/api/meetings/{id}/material`, and the list on `/meetings`. Deliberately not a second
  `board_pack_item`: no position, no note, no publication state, because it makes no claim
  about the agenda. Assigning a document above the caller's clearance answers **404, not
  403**, and a document that does not exist answers identically — the pair is the oracle,
  not either half.
- **ADR-018 came out of building it, and is the more portable result.** The product answered
  "what happens to material a reader may not see?" two opposite ways: `version_chain`
  disclosed a count, `packs._fetch_items_for_packs` argued in its own docstring that a count
  is "the same disclosure as returning a placeholder, just quieter". `rules.md` §2 stated the
  count rule as though universal — but it was written for **retrieval**, where an answer
  claims completeness, which is why `retrieve.py:277` runs its search twice purely to learn
  the withheld count. §2 amended under that date. The rule: **a count when a reader would
  otherwise mistake a partial view for a complete one, erasure when the collection makes no
  completeness claim.** A published pack claims completeness and gained a count;
  `/documents` and quarantine are browse views and keep erasing, now saying so.
  `tests/test_withheld_discipline.py` fails any clearance-filtered collection that declares
  neither, so this cannot be decided by whichever implementation merges first again.
- **A leak was found in this work and fixed inside it.** `superseded_by_id` was returned
  unconditionally, and because a chain's sensitivity may *rise*, it handed out the id of a
  withheld document. That is not a dangling handle: `_document_id` is `uuid5` over a **public**
  namespace constant plus the content hash, so a holder of candidate plaintext can derive the
  id and compare — a content-confirmation oracle, the #147 scenario without needing intake.
  Every read path now nulls the pointer when the successor is above the caller's clearance.
  Found by a test asserting against the **raw response body**, not by review.
- **`tests/test_p4_leak_sweep.py` generalises that finding into P4's exit criterion.** It
  does not name endpoints: it walks `app.openapi()`, calls every reachable document-bearing
  GET as a low-clearance caller, and asserts that nothing identifying a confidential
  document appears in the raw bytes. A route added later joins the sweep by existing, which
  is the property a hand-written list cannot have — and the leak above was in a *new field*,
  which no list would have covered. **Both redaction paths were mutation-tested**: disabling
  the SQL one fails the sweep on `/api/documents` and the single-document GET, disabling the
  in-memory one fails it on `/versions`. A negative test that has never been seen to fail is
  not evidence.
- **Chunk and document ids are derived** (`uuid5` over workspace + content hash + ordinal),
  so a crashed intake replays onto the same graph nodes rather than orphaning a second set.
  The workspace is in the key because `0022` permits two tenants to hold byte-identical
  documents, and keying on the hash alone would have made `MERGE` fuse their bridge nodes.

## Product P5 — Meeting, agenda, and board-pack lifecycle — ✅ ACCEPTED 2026-12-23 (started 2026-10-08)

Plan: [#226](https://github.com/Cloverag/callosum/issues/226). Full table, ids and recorded
exceptions: [ROADMAP.md § P5 checkpoints](./ROADMAP.md#p5-checkpoints). Ids are `P5-A` …
`P5-E`; merged commit subjects say `CP5A`/`CP5B`/`CP5D`, which collide by case with P2's
`CP5a`/`CP5b` (#233).

| Checkpoint | State |
|---|---|
| P5-A — audit every `packs` / `agenda` mutation | ✅ merged (#227) |
| P5-B — pack builder UI | ✅ merged (#229) |
| P5-C — review: stale / missing / unresolved | ✅ merged (#289); definitions approved by Devguru 2026-12-22 (#226) |
| P5-D — agenda editing | ✅ merged (#228) |
| P5-E — attendance / objectives | ✅ option A (#292): misleading field renamed; both deferred outside the exit criteria |
| Gate | ✅ [packet](./docs/reviews/2026-12-22-p5-gate-packet.md) assembled at `30d583f`, accepted 2026-12-23 |

Sends (email/calendar) are a recorded exception for the P5 gate; P5 covers publishing.

Open decisions for the maintainer, with recommendations:
[`docs/reviews/2026-12-11-maintainer-decisions.md`](./docs/reviews/2026-12-11-maintainer-decisions.md)
(posted on #226, 2026-12-11).

## Measured on `feat/p4-document-versions` (2026-08-23)

A real local run against Postgres 16.14 and Neo4j, not a collection. Not on `master`: the
branch is unmerged, and the #150 review hold stands.

| | On `master` `8ac1266` | This branch | Δ |
|---|---|---|---|
| Backend, gated | 725 | **750 passed**, 5 deselected | +25 |
| Backend, ungated selection | 252 | **253** | +1 |
| Frontend | 272, 19 suites | **281 passed**, 19 suites | +9 |
| API | 70 ops / 53 paths / 12 routers | **72 ops / 55 paths / 12 routers** | +2 ops |
| Migration head | `0022_doc_content_hash_uq` (22) | **`0024_document_version`** (23) | +1 |
| ADRs | 15 | **16** (016 reserved for #153) | +1 |

**The +25 reconciles exactly, and none of it is a miscount.** `tests/test_document_versions.py`
contributes 20 and `tests/test_p4_leak_sweep.py` contributes 4; the 25th is
`test_an_applied_migration_is_unchanged`, which is parametrized per migration file, so
`0024` adds one case (22 → 23). The ungated selection moves by that one case alone, because
both new files skip at module level without `CALLOSUM_RUN_INTEGRATION=1`. Every figure comes
from diffing the gated collection against a worktree at `master`, because a count derived by
arithmetic is exactly the kind that has been wrong here before.

**The product track does not move.** P4 Versions is a *work item*, not an exit gate;
`rules.md` §4 is explicit that only an exit gate advances the accepted count, which stays
at **3 of 13**.

## Measured on `a0c1f4d` (2026-08-22)

CI run 32588329583 on `master` — a real run against Postgres and Neo4j, not a collection.

| | |
|---|---|
| Backend, gated | **700 passed**, 5 deselected |
| Backend, ungated selection | 235 |
| Frontend | **218 passed**, 15 suites |
| API | **70 operations** / 53 paths / 12 routers |
| Migration head | `0022_doc_content_hash_uq` (22) |
| Commits | 414 |

The mechanism gate is **not** part of CI and was not re-run for this figure; the byte-identity
claim recorded above still belongs to the run it names.
