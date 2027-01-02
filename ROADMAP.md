# Meridian / Callosum Roadmap and Completion Gates

This is the single authoritative development roadmap. It replaces the former
`path_to_completion.md`. `FEATURES.md` is a non-binding feature catalog; a feature is
not committed or “done” unless this roadmap assigns it to a checkpoint and the checkpoint
exit criteria are met.

## Operating rule

Work is strictly sequential. Start the next checkpoint only after the current one passes
every exit criterion, its evidence is reviewed, and any exception is recorded with an
owner and due checkpoint. A merged PR, prototype screen, or plausible demo is not enough.

Every checkpoint produces a decision record, risk-appropriate tests (including negative
security cases), updated docs/status, runnable verification commands, and a reviewed diff.
No checkpoint may weaken evidence verification, human approval, RBAC, provenance, or audit
requirements.

## Current progress — 2027-01-02

| Track | Completed | Active | Remaining |
|---|---:|---|---:|
| Research engine | **14 / 14** accepted (`R0`–`R13`) | — research track CLOSED 2026-07-18, baseline frozen at `6ed5ed5` | 0 |
| Meridian product | **6 / 13** accepted (`P0` to `P5`) | **P3 ACCEPTED 2026-12-23** at `4beb403` — [packet](./docs/reviews/2026-12-23-p3-gate-packet.md) · **P4 ACCEPTED 2026-10-08** at `7f8a84b` — [packet](./docs/reviews/2026-10-08-p4-gate-packet.md) · **P5 ACCEPTED 2026-12-23** — [packet](./docs/reviews/2026-12-22-p5-gate-packet.md) · **P6 built, not accepted** — [draft packet](./docs/reviews/2026-12-24-p6-gate-packet.md) · **P7 and P8 built, not accepted** — packets [P7](./docs/reviews/2027-01-02-p7-gate-packet.md), [P8](./docs/reviews/2027-01-02-p8-gate-packet.md) | **7** (`P6`–`P12`) |

The counts must not be combined into one percentage: the research track validates the
memory engine; the product track makes it a deployable board operating system. P3 gave the
product an authenticated API and an OIDC identity. CI has run the gated suite against real
Postgres and Neo4j on every pull request since #120. The mechanism gate is still not part
of CI.

**There is a public demo:** [callosum-demo.vercel.app/demo](https://callosum-demo.vercel.app/demo)
(PR #202, `7c260cd`). There is still no integration layer and no pilot. Founder and exec
see the same pack on that demo because the corpus has no sensitivity-4 document on
`master` — that is #203 / PR #204, not a product bug.

**2027-01-02: P7, P8 and P8.5 are merged** (#350, #351, #352), at Devguru's direction. Merging is not accepting: P6, P7 and
P8 each wait for a maintainer who did not build them. Seven rows of P8.5 (41, 49, 52, 61, 62, 65 and 66) wait for both maintainers.

**2026-12-27: the frontend is redesigned** ([#339](https://github.com/Cloverag/callosum/pull/339)): a new look with five colour
combinations, an assistant panel beside every page that opens the app's own forms and writes
nothing by itself, and document text for readers cleared for it (ADR-020). It opens no phase and
closes none. The public demo has not been redeployed with it.

**2026-12-23: P3 and P5 are accepted, and P6 is under way.** The six
decisions raised on 2026-12-11 (P5-C definitions, P5-E option, three frontend merges made without the maintainer's
OK, #283, the pilot, backend ownership) are collected with recommendations in
[`docs/reviews/2026-12-11-maintainer-decisions.md`](./docs/reviews/2026-12-11-maintainer-decisions.md)
and posted on #226. The founder review
([`docs/reviews/2026-12-11-founder-review.md`](./docs/reviews/2026-12-11-founder-review.md))
proposes a concierge pilot on the P5 flow before P6; that is advice for the maintainer and
does not change any gate.

*(Previous "current progress" pin: 2026-08-22, which still said there was no public
deployment. That sentence is false as of #202.)*

### P2 checkpoint status

P2 is being delivered one aggregate root per checkpoint, each with its own migration,
domain module, and tests.

| Checkpoint | Aggregate | Migration | Status |
|---|---|---|---|
| CP1 | `Meeting` | `0007_meeting` | ✅ merged (PR #17) |
| CP2 | `AgendaItem` | `0008_agenda_item` | ✅ merged (PR #20) |
| CP3 | `BoardPack` / minutes | `0010_board_pack` | ✅ merged (PR #33) — delivered out of order, exception closed with issue #23 |
| CP4 | `Decision` / `DecisionStance` | `0009_decision` | ✅ merged (PR #22) |
| CP5a | `BoardMember` directory | `0012_board_member` | ✅ merged (PR #42, issue #39) |
| CP5b | membership wiring + `principal` scoping | `0013_principal_rls` | ✅ merged (PR #43, issue #40) |
| CP6 | `Resolution` / `ResolutionVote` | `0014_resolution` | ✅ merged (PR #54) |
| CP7 | `Commitment` / `CommitmentUpdate` | `0015_commitment` | ✅ merged (PR #57) |
| CP8 | `AuditEvent` | `0016_audit_event` | ✅ merged (PR #61) |
| CP9 | notification | — | ⏸️ **deferred to P8** — recorded exception, owner Devguru-codes, issue #62 |
| CP10 | P2 exit gate (no migration) | — | ✅ **PASSED 2026-07-29** — [acceptance record](./docs/reviews/2026-07-29-p2-acceptance.md) |

CP5 was split into **CP5a** (the `BoardMember` directory) and **CP5b** (wiring `membership`
and scoping `principal`) once CP5a's security review showed that clearance was still being
read from the legacy `principal.clearance` column. Detail for CP6–CP10 is in
[docs/proposals/2026-07-27-p2-remaining-checkpoints.md](./docs/proposals/2026-07-27-p2-remaining-checkpoints.md).

**CP3 exception — closed.** CP4 took the `0009` slot that CP3 had reserved, so CP3 shipped
later as `0010`. The chain stayed linear and valid throughout; both checkpoints are merged
and the recorded exception (issue #23) is closed.

**CP9 deferred to P8 — recorded exception (owner: Devguru-codes, issue #62).** Nothing in P2
produces a notification: there is no dispatcher, adapter, scheduler, or user-facing trigger.
Building the table now would put a schema in the frozen chain that no code writes to, designed
against zero real call sites. P8 is where notification *delivery* lives, alongside the retry
state CP7 already models on `commitment`. The proposal's own dependency graph notes that CP9
is the only checkpoint whose removal does not break the chain — CP10 depends on CP8, not CP9.
**Do not close CP9 by adding an empty table.**

**Migration numbers have shifted since the CP5–CP9 proposal was written.** That document
assigned `0011_board_member` through `0015_notification`. `0011` was taken by the P1
control-plane RLS patch (PR #38, issue #32) and `0012`/`0013` by CP5a/CP5b, so the numbers in
the proposal are one to two slots behind. Take the next free slot from
`meridian/migrations/versions/`, not from the proposal.

**Released:** migrations `0011`–`0013` are frozen in tag **`meridian-p1.0.5`** (2026-07-28).
See [docs/reviews/2026-07-28-meridian-p1.0.5-freeze.md](./docs/reviews/2026-07-28-meridian-p1.0.5-freeze.md)
for the verification record and the three limitations carried forward.

### Retrieval core is FROZEN (2026-07-17)

The retrieval core — extraction, verifier, quarantine, planner, grounding/entity linking,
multi-hop traversal, RBAC, approval — is **frozen**. R12 (instrumentation + infrastructure
and benchmark fixes) is merged to `master` (PR #2); it changed **no** core algorithm.

**The rule going forward: a change to the retrieval core requires evidence from evaluation,
not intuition.** A new grounding, linking, abstention, or extraction algorithm is justified
only by a *measured, repeatable* gap in the benchmark, reviewed and recorded in
`docs/findings.md`. The R12 session is the precedent: instrumentation showed the suspected
grounding deficit was partly a benchmark artifact and a partly-fixed infrastructure bug, so
the planned abstention algorithm was **not** built. See `docs/reviews/2026-07-17-r12-
instrumentation.md` (Decision fields open for the reviewer) and the "Future Research" section.

**Before any core change, the current bar is: verify → document → validate.** Stabilise the
evaluation (multi-run stability report), close or characterise the remaining infrastructure
noise (bge-m3 NaN), and validate on messy real-world documents. Only a bottleneck that
survives all three is grounds to unfreeze.

### Integrity correction

`R7` is represented by Meeting 13, ontology v2, temporal gold questions, findings run 12,
and the annotated `eval-baseline-v2` tag on commit `932f15a`. A local clone that lacks this
tag must fetch tags before auditing progress. The next permitted checkpoint is **R8**.

**Latest gate audit (2026-07-16):** the fast suite passed under Python 3.12.10
(`.venv\\Scripts\\pytest.exe -q`: 24 passed, 5 deselected). Fresh Postgres and Neo4j
services started successfully, but a fresh local reproduction could not proceed because
Ollama was unavailable at `http://localhost:11434`. This is a local-environment limitation,
not a defect in the already-pinned R7 baseline.

---

# Track A — Verified institutional-memory research engine

## Completed research checkpoints

| ID | Capability | State | Evidence |
|---|---|---|---|
| R0 | Hybrid graph + vector architecture joined by shared chunk UUID. | ✅ Complete | `docs/architecture.md`, schema, `store.py` |
| R1 | Loading, hash-dedupe, offset-preserving chunking, embeddings. | ✅ Complete | `ingest.py`, deterministic offset tests |
| R2 | Verified extraction: every edge needs a located quote; invalid edges are quarantined. | ✅ Complete | `extract.py`, tests, findings runs 1–4 |
| R3 | Postgres/pgvector and Neo4j storage connected by shared UUID. | ✅ Complete | schema, `store.py` |
| R4 | Hybrid retrieval with pre-query, fail-closed RBAC. | ✅ Complete | `retrieve.py`, confidential test case, findings run 3 |
| R5 | Multi-hop traversal and canonical entity grounding. | ✅ Complete | retrieval/evaluator grounding-traversal split |
| R6 | Stratified reproducible evaluation: gold graph, ablation, GER, precision, CSV log. | ✅ Complete | `evaluate.py`, gold set, `eval-baseline-v1` |
| R7 | Temporal reasoning: `SUPERSEDES` across documents and ontology-v2 `REQUESTED`. | ✅ Complete | Meeting 13, temporal gold cases, findings run 12, `eval-baseline-v2` |

## IG-1 — Reconcile and pin the V2 baseline

**Goal:** Make R7 reproducible before changing the research core again.

**Work:**

- Run the documented evaluation under Python 3.12 with Meetings 12/13 and confidential
  corpus, using a clean local database.
- Record commit SHA, provider/model, prompt, ontology, corpus, temporal results,
  grounding metrics, and RBAC results; append the experiment CSV.
- Compare the result to run-12 claims. Create annotated `eval-baseline-v2` only if it
  truthfully represents the reproducible run; otherwise correct the historical claim.

**Exit checklist:**

- [ ] Fast deterministic tests pass in the supported Python 3.12 environment.
- [ ] A clean environment reproduces the seeded evaluation from documented commands.
- [ ] Temporal and RBAC cases run and their results are recorded.
- [ ] The V2 tag exists with truthful evidence, or the prior tag claim is corrected.

## R8 — Entity aliases and resolution policy — implementation complete; live measurement pending

**Goal:** Measure and safely handle one entity appearing as “Raj”, “Rajesh”, and
“R. Malhotra” without silently merging different people.

**Work:** add Board Meeting 14; add alias, same-name, and abstention gold cases; define a
reviewed alias/merge policy; compare exact matching, reviewed aliases, and planner
grounding.

**Exit checklist:**

- [x] True aliases and false merges are distinguishable in corpus and gold set.
- [x] Alias links retain evidence and human-review provenance.
- [ ] Precision, recall, GER, and false positives are measured against IG-1 (requires Ollama).
- [x] Existing graph facts retain source attribution and meaning.

## R9 — Conflicting evidence and provenance — implementation complete; live measurement pending

**Goal:** Preserve conflicts instead of inventing a single answer.

**Work:** add Meeting 15 and supporting sources with materially conflicting facts; add
gold cases requiring both claims, source/date context, and explicit uncertainty.

**Exit checklist:**

- [x] Both claims remain independently sourced and permission-filtered.
- [x] Gold cases require both claims and prohibit an unsupported approved target.
- [ ] Conflict recall and unsupported-resolution failures are reported (requires Ollama).

## R10 — Context-dependent references and coreference limits — implementation complete; live measurement pending

**Goal:** Safely resolve or abstain on references such as “that proposal” and “the prior
motion.”

**Work:** add Meeting 16 with references, distractors, and ambiguity; isolate whether
chunk context, graph context, or a reviewed coreference stage fixes a measured gap.

**Exit checklist:**

- [x] Ambiguous references have a no-link / needs-review gold case.
- [x] Correct links retain original source spans.
- [x] Evaluation has a distinct `coreference` stratum; live failure rates remain pending.

## R11 — Messy-document benchmark — implementation complete; live measurement pending

**Goal:** Test the engine beyond clean synthetic transcripts.

**Work:** add realistic typos, interrupted dialogue, inconsistent names, long sections,
emails, tables, PDF/DOCX fixtures, and confidentiality cases; build a hand-reviewed
benchmark by document type.

**Exit checklist:**

- [x] TXT, Markdown, VTT, DOCX, and PDF fixtures load in deterministic tests; restricted Markdown is included for RBAC setup.
- [ ] Results by document type and failure reason require a live extraction/evaluation run.
- [x] Fixture assertions and the local rendering limitation are documented.

## R12 - Grounding abstention and scalable candidates - implementation complete; live measurement pending

**Goal:** Make entity linking precise at larger graph sizes.

**Work completed:** semantic candidates now come only from chunks returned by the
clearance-filtered vector search. Neo4j repeats the chunk-clearance predicate before their
canonical names enter the planner prompt. The planner is explicitly instructed to abstain,
and its output is restricted to the supplied candidates as a runtime guard.

**Exit checklist:**

- [x] No-referent cases are first-class: the planner contract permits an empty entity list and model output outside the candidate set is discarded.
- [x] Candidate selection is permission-scoped and deterministic coverage verifies its clearance predicate.
- [x] Candidate recall, grounding accuracy, false positives, latency, and downstream traversal effects **measured live (2026-07-17)** — candidate recall 100% on retrieved questions, planner-dominated latency ~20:1, precision fault reduced to a single case. Instrumentation merged (PR #2); reviewer acceptance vs `eval-baseline-v2` pending in `docs/reviews/2026-07-17-r12-instrumentation.md`. **Finding: abstention not justified — core frozen instead of extended.**

## R13 - Research handoff and frozen baseline - ✅ COMPLETE (2026-07-18, owner: Raghav)

**Goal:** Close the research phase with a reproducible contract for product work.

**Work completed:** `docs/research-handoff.md` consolidates reproducible commands, the
named baseline, capability/evidence/limitation matrix, frozen-core exception process, and
the decision rule for P0. The R8–R12 live evaluation ran cleanly on 2026-07-18 (full 21/21
denominator, gated planner adopted); acceptance is recorded in
`docs/reviews/2026-07-18-r13-acceptance.md`. **Accepted baseline commit: `6ed5ed5`.**

**Exit checklist:**

- [x] The handoff lists commands, corpus/evidence references, and limitations for every implemented capability.
- [x] The freeze boundary and exception record are documented.
- [x] R8-R12 live-evaluated and reviewed — clean 21/21 A/B, gated planner accepted (`docs/reviews/2026-07-18-r13-acceptance.md`).
- [x] Baseline accepted and frozen at `6ed5ed5`; to be tagged as the immutable research baseline (new tag — `eval-baseline-v1/v2` are the older R6/R7 baselines).
- [x] Product checkpoint P0 is now **authorized**.

---

# Future Research — open questions, not planned features

These are recorded as **questions the evidence has not yet answered**, deliberately not as
committed checkpoints. None authorises a core change; each names what would have to be
*measured* first. This section exists so that "we should improve grounding" never re-enters
the roadmap as an assumption — it must arrive as a reproduced gap.

- **Does any grounding weakness survive a clean benchmark?** The 2026-07-17 run showed the
  apparent grounding deficit was partly benchmark design and partly infrastructure noise, and
  that on a densely-linked graph *seed-grounding accuracy does not track answer correctness*
  (a question can seed the "wrong" of two linked decisions and still answer correctly via
  traversal). Open question: after a fully clean rerun, is there a repeatable grounding gap at
  all — and if so, is it a linker problem or a metric problem? No abstention or linker work is
  justified until this is answered with evidence.

- **What is the root cause of the intermittent bge-m3 NaN?** It persists at a low rate even
  with the model resident (`keep_alive`) and is not reproducible in isolation (0/27 in
  controlled probing), so it is not cold-reload or GPU eviction (the chat model is cloud-
  hosted and never touches local VRAM). Open question: is it a bge-m3/llama.cpp compute fault,
  an Ollama concurrency issue, or input/state-specific? Until understood, it is *contained*
  (excluded from grounding metrics, never mis-scored) but not *closed*. No further workaround
  without a demonstrated cause.

- **Coreference (M16) is an unbuilt capability, not a bug.** "that proposal" / "the prior
  motion" fail because there is no reference-resolution stage. Open question: does chunk
  context, graph context, or a reviewed coreference stage close a *measured* gap — and is the
  gap large enough on realistic input to justify a new stage? Belongs behind the real-world
  validation set, not ahead of it.

- **Conflict synthesis (M15) is a presentation gap, not a retrieval one.** Both conflicting
  sources are retrieved with provenance (recall 100%); the answer layer does not always
  present the disagreement. Open question: is this an answer-prompt refinement (cheap, no core
  change) or does it need structured conflict signalling?

- **Does the frozen core generalise off its own corpus?** The benchmark shares our author and
  our tidiness. Open question: on messy real-world documents (see
  `docs/proposals/2026-07-17-real-world-validation-corpus.md`) do quarantine rate, grounding,
  and abstention degrade gracefully? A held-out set that *fails to* lower the numbers is strong
  generalisation evidence; whichever capability breaks first is the next evidence-backed reason
  to unfreeze.

- **Identity disambiguation under colliding surface forms.** The current alias fixture tests
  one cluster vs one outsider. A harder draft (two clusters sharing tokens: "Raj"/"Rajesh",
  "R. Malhotra"/"R. Kumar" — `docs/proposals/2026-07-17-meeting14-identity-draft.md`) is
  proposed for review. Open question: does candidate grounding + `ALIAS_OF` keep two people
  distinct when their forms nearly collide, without a linker change?

---

# Track B — Meridian Board Operating System

This track begins only after R13. It turns Callosum’s verified memory engine into the
founder-facing board workflow specified in `PRD.md`.

## P0 — Product contract and delivery controls — ✅ ACCEPTED

**Goal:** Make the PRD executable.

**Work:** assign product, engineering, security, and pilot owners; create requirements
traceability; set decision-log/change-control rules; lock pilot segment and V1 scope.

**Exit:** every V1 requirement has owner, priority, dependency, and testable evidence;
human-control/evidence/RBAC invariants are signed off; no static prototype is called built.

## P1 — Production security, tenancy, and governance design — ✅ ACCEPTED

Shipped and re-frozen across `meridian-p1` → `p1.0.1` (conflict-scan tenant scope) →
`p1.0.2` (Neo4j query gateway, defect class D-001) → `p1.0.3` (deterministic mechanism
eval gate) → `p1.0.4` (workspace-scoped `entity_conflict` unique key). The exit criterion
"unauthorized content is blocked in Cypher" was initially unmet — see the F2 defect in
`docs/proposals/2026-07-20-p2-measurement-neo4j-tenant-surface.md` — and was closed by the
`p1.0.1` patch before P1 was accepted.

**Goal:** Define access, retention, and processing rules before real board data enters a
web application.

**Work:** specify tenancy, identity, role/object policy, invitation lifecycle, audit,
retention/deletion, consent, encryption, secrets, backups, incident response, processors,
and residency; evolve clearance-only retrieval to reviewed object-level policy.

**Exit:** security approves threat/data-flow models and role matrix; unauthorized content is
blocked in SQL, Cypher, quotes, chunks, logs, APIs, and UI; transcript policy is approved.

## P2 — Durable product domain and migrations — ✅ ACCEPTED

Checkpoint-by-checkpoint status is tracked in the P2 table under
[Current progress](#p2-checkpoint-status).

**Goal:** Model the board workflow absent from Callosum.

**Work:** migrate workspace, member, board, meeting, agenda/pack/minutes versions,
decision, resolution, commitment, notification, and audit objects; define lifecycle states,
publication/version semantics, ownership, and retries.

**Exit:** migration/recovery plan is tested; invalid transitions and cross-workspace access
are rejected; superseded/published records preserve immutable history.

## P3 — Authenticated API and accessible application shell — ✅ ACCEPTED 2026-12-23

**Frozen 2026-08-01 at `caf650d`** — [freeze record](./docs/reviews/2026-08-01-p3-freeze.md).
At the freeze, one exit criterion was met, one was partial and one was not met, because
CP-F/CP-G/CP-H were deferred (#93). They were built in #330 and #331, and the phase was
**accepted 2026-12-23 at `4beb403`** — [packet](./docs/reviews/2026-12-23-p3-gate-packet.md).
Accessibility is checked automatically, not audited by a person.

### Checkpoint status (2026-08-01)

Design in [docs/proposals/2026-07-29-p3-implementation-roadmap.md](./docs/proposals/2026-07-29-p3-implementation-roadmap.md);
decisions in ADR-009 – ADR-014.

| CP | Scope | Status |
|---|---|---|
| §5 | work needing no decision | ✅ tenancy guard · id lookup · error taxonomy · `decisions.ts` fix · `/commitments` |
| CP-A | identity + session | ✅ `principal_identity` · subject resolution · OIDC/Keycloak · workspace selection · OpenAPI guard |
| CP-B | first vertical slice | ✅ `/api/resolutions` + real client, mock deleted |
| CP-C | remaining mechanical reads | ✅ **7 / 7** — `board_members` `agenda` `meetings` `packs` `minutes` `decisions` `commitments`. *Corrected 2026-08-01: the API landed for all seven in P3, but the `decisions` and `commitments` **client** swaps were missed and only completed during the demo build-out. The checkpoint was reported complete when it was 5/7 on the frontend.* |
| CP-D | writes + 409 concurrency | ✅ **complete** — D1/D2 all eight aggregates; D3 client write path with actionable 409 handling |
| CP-E | the four orphan mocks | ✅ **complete** — `documents` live; `insights` audited tile by tile; `graph` + `assistant` deferred to P6 (recorded exception, issue #100) |
| CP-F | states, rate limits, observability | ✅ merged (#331, `4beb403`) |
| CP-G | accessibility | ✅ merged (#331): automated checks only, no human tester |
| CP-H | P3 exit gate | ✅ [packet](./docs/reviews/2026-12-23-p3-gate-packet.md) accepted 2026-12-23 at `4beb403` |

**Six of the seven mock swaps found a contract defect**: nothing enforced the TS↔Python
correspondence at all; `include_inactive` was invented *and* lossy; three phantom
`Meeting` fields (`agenda`, `objectives`, `sensitivity`); a nullable scheduling window
declared as required; `clearance` accepted as a *client* argument on packs; and
`board_member_id` declared on `DecisionStance` but dropped by `_row_to_stance`, so a
stance resolved to a director arrived looking unresolved. Each is now pinned by a
cross-language test that reads the TypeScript and compares it to the Python.

**`commitments` was the exception, and the reason generalises.** It is the only mock
written *after* its domain shipped, against the real contract rather than ahead of it —
fields, statuses, transitions and the `NULLS LAST` sort all matched. Every defect above
came from a mock authored before the Python existed. Write the domain first and the
swap is a change of transport; write the mock first and it is a negotiation.

**Open decisions:** D7 (who may read the audit trail) gates only the `audit` endpoint.
The CP-E orphans need a call each — `graph` and `assistant` recommended for deferral to
P6, `insights` for a tile-by-tile derive-or-delete audit.


**Goal:** Provide a secure founder-facing interface over approved core functions.

**Work:** select/document stack; build sign-in, workspace selection, role-aware navigation,
dashboard, directory, withheld/error/loading states, secure API contracts, rate limits, and
observability.

**Exit:** users access only authorized workspaces; UI distinguishes draft/approved/withheld/
failed states; primary flows pass keyboard and accessibility smoke checks.

## P4 — Board workspace, members, and source intake — ✅ ACCEPTED (2026-10-08)

**Accepted 2026-10-08 at `7f8a84b`** — [packet](./docs/reviews/2026-10-08-p4-gate-packet.md). The first attempt (2026-08-24) was refused on
#166; the second passed with its not-covered gaps accepted. Follow-up recorded at signing: non-admin
membership grants need founder/admin approval (#225). The product track is **4 of 13**.
Checkpoint detail in [phase.md](./phase.md).

| Work item | State |
|---|---|
| Members | ✅ shipped early as P2 CP5a / CP5b |
| Document intake / import · metadata / sensitivity · duplicates · quarantine state | ✅ merged (#128) |
| Versions | ✅ built 2026-08-23 (`0024_document_version`, ADR-017) |
| Workspace / meeting assignment | ✅ built 2026-08-24 (`0025_meeting_document`, ADR-018) |
| Membership grant / revoke (audited) | ✅ shipped (#186); non-admin grants need founder/admin approval from 2026-10-08 (#225) |
| Exit gate | ✅ accepted 2026-10-08 — [packet](./docs/reviews/2026-10-08-p4-gate-packet.md) |

**Recorded gap — CLOSED.** Intake applied no sensitivity ceiling: a clearance-1 principal
could file a sensitivity-3 document. Raised in #128's review, decided in #143 and shipped in
#144 (`SensitivityAboveClearanceError`, 403, a refusal rather than a clamp). Kept here as the
record of a gap that was decided rather than patched in quietly.

**Versions, 2026-08-23 — built, and it does not move the count.** A document is corrected by
supersession, never by mutation (ADR-017). The load-bearing rule is that a revision may
**never lower** sensitivity: a corrected confidential document filed as public would
republish its lineage a clearance rung down, and content-hash dedup cannot catch it because
a correction differs by construction. Withheld revisions in a chain are disclosed as a
**count**, never a title, and `current_id` is null rather than promoting a superseded
revision. `rules.md` §4 is explicit that only an exit gate advances the accepted count, so
the product track stays at **3 of 13**.

**Meeting assignment, 2026-08-24 — built, and it does not move the count either.** A
document can now be assigned to a meeting as source material (`0025_meeting_document`),
which is the step *before* a board pack exists: someone says "this contract is for the
March board" days before anyone assembles the pack, and until now there was nowhere to
record it. Deliberately not a second `board_pack_item` — no position, no note, no
publication state, because it makes no claim about the agenda.

**ADR-018 came out of building it.** The product answered "what happens to material a
reader may not see?" two opposite ways — `version_chain` disclosed a count,
`packs._fetch_items_for_packs` argued in its own docstring that a count is "the same
disclosure as returning a placeholder, just quieter" — and nothing said which case was
which. `rules.md` §2 stated the count rule as though universal; it was written for
**retrieval**, where an answer claims completeness (`retrieve.py:277` runs its search
twice purely to learn the withheld count). §2 is amended under that date, and the rule is
now: a count when a reader would otherwise mistake a partial view for a complete one,
erasure when the collection makes no completeness claim. A published board pack claims
completeness, so it gained a count; `/documents` and quarantine are browse views and keep
erasing. `tests/test_withheld_discipline.py` fails any clearance-filtered collection that
declares neither, so the next one has to choose.

**Goal:** Establish a single source of truth for board participants and material.

**Work:** implement members, document intake/import, metadata/sensitivity, versions and
duplicates, processing/quarantine state, and workspace/meeting assignment.

**Exit:** membership is authorized/audited; document lifecycle is visible; restricted titles,
text, quotes, graph facts, and hints cannot leak.

## P5 — Meeting, agenda, and board-pack lifecycle — ✅ ACCEPTED 2026-12-23

**Goal:** Enable a founder to prepare and publish a permissioned pre-read.

**Work:** build meeting lifecycle, attendance/objectives, agenda editing/timeboxes,
evidence-backed agenda draft, pack assembly/review/version/publish, and explicitly
confirmed calendar/email adapters.

**Exit:** a meeting reaches a versioned published pack; review identifies missing/stale
material and unresolved commitments; publishes and sends are auditable confirmations.

### P5 checkpoints

Started 2026-10-08. The plan, with lanes and done-when criteria, is
[#226](https://github.com/Cloverag/callosum/issues/226); this table records state.

**Ids are `P5-A` … `P5-E`, hyphenated, never `CP5A`.** P2 already owns `CP5a` / `CP5b`
(the `BoardMember` directory and membership wiring, above), and case alone does not tell
them apart: `git log --grep` and GitHub search are case-insensitive (#233). The merged
commits predate this and say `CP5A` / `CP5B` / `CP5D`; commit messages cannot change, so the
mapping is kept here.

| Checkpoint | Commit subjects say | Lane | Work | State |
|---|---|---|---|---|
| **P5-A** | `CP5A` | Full | Audit every mutation in `packs` and `agenda` | ✅ merged (#227, `4c217b4`) |
| **P5-B** | `CP5B` | Fast | Pack builder UI on existing endpoints | ✅ merged (#229, `f5bcf24`) |
| **P5-C** | — | Full | Review: stale material, missing material, unresolved commitments | ✅ merged (#289, `30d583f`) to the definitions Devguru approved on 2026-12-22 (#226: A = count, B = workspace-wide): `GET /api/meetings/{id}/pack-review` plus a "Before you publish" section in the pack builder |
| **P5-D** | `CP5D` | Fast | Agenda editing: edit, delete, reorder, timebox | ✅ merged (#228, `c495690`) |
| **P5-E** | `CP5E` | — | Attendance / objectives | ✅ option A: readiness field `attendee_count` renamed `active_board_member_count` (it counted every active board member, not attendees); attendance and objectives are a **recorded exception outside the P5 exit criteria**, which do not mention them |
| Gate | — | — | P5 packet per `docs/reviews/GATE_TEMPLATE.md` (#222) | ✅ [packet](./docs/reviews/2026-12-22-p5-gate-packet.md) assembled at `30d583f`, accepted 2026-12-23 |

Also in scope but not a checkpoint: #230 (`5fe90cb`), `publish_preread` records nothing
when the pack is already published.

**Recorded exceptions** (from #226), stated here because they change how the exit
criterion reads:

- **Sends are deferred.** P5 covers *publishing*; email and calendar adapters are out of
  scope for the P5 gate, as a recorded exception. "Publishes and sends are auditable
  confirmations" is therefore scored on publishes; no delivery may be recorded that did
  not happen (`rules.md` §2).
- **Backend ownership for P5** sits with the coding session for the phase, per the
  maintainer's 2026-10-08 decision (same pattern as the P3 interim, `rules.md` §5).

## P6 — Live meeting context and controlled capture

**Goal:** Make meetings strategic without treating AI output as truth.

**Work:** build live agenda/pack, cited Q&A, consent-governed transcript/notes intake,
candidate decisions/actions/positions, corrections, and review queues.

**Exit:** answers are cited and permission-filtered; every candidate is editable/reviewable;
confidential multi-hop graph content has regression coverage; no candidate auto-commits.

### P6 checkpoints

Started 2026-12-23. Cited, permission-filtered Q&A (`POST /api/ask`) and the live graph
(`GET /api/graph`) were built before P6 opened and count toward it.

| Checkpoint | Lane | Work | Done when | State |
|---|---|---|---|---|
| **P6-A** | Full | Notes intake with a consent record; suggested decisions, actions and positions; review; approved records keep the notes' sensitivity | Every suggestion shows its exact source words, can be edited, and reaches the record only through a named person's approval | ✅ merged 2026-12-23 (PR #333, `ac99c65`) |
| **P6-B** | Fast | One meeting view: agenda, pack, open actions and notes together (FR-LIVE-01) | A presenter runs a meeting without leaving the page | ✅ merged (PR #334, `95ab10d`); document text became readable in #339 (below) |
| **P6-C** | Full | Corrections: who, when and why on an edited decision or action, and adding one by hand (FR-LIVE-04) | Each correction keeps its author, time, reason and source | ✅ merged (PR #334, `95ab10d`) |
| **P6-D** | Full | Evidence: suggestion quality measured with the normal model on made-up transcripts, and a check that the exit's multi-hop clause is covered | Results recorded from a run at a named SHA | 🔨 merged (PR #335, `5986ebf`): `tests/test_ask_rbac_integration.py` (the existing test covered the graph page, not answers) and `scripts/eval_notes.py`. **The quality bar is not met**: three complete runs found 19 of 20, and two of them suggested a skipped item as a decision ([packet §2](./docs/reviews/2026-12-24-p6-gate-packet.md)) |
| **P6-E** | Full | The rest of FR-LIVE-04: who was at a meeting, and corrections to the notes themselves; a browser test of the whole notes flow | Each correction keeps its author, time and reason, and the old version | 🔨 built 2026-12-27, waits for merge |
| Gate | — | P6 packet per `docs/reviews/GATE_TEMPLATE.md` | A maintainer who did not build it signs | [draft](./docs/reviews/2026-12-24-p6-gate-packet.md), not ready to sign |

**Decided by Devguru, 2026-12-23** (PRD §17 item 4):

1. **Consent.** One person recording how people agreed is enough. A per-workspace setting
   that asks for everyone's own consent is welcome later and is not built.
2. **Retention.** Nothing is deleted, so an important document cannot be lost by accident. A
   document that no longer holds is replaced by a revision, and the old one says so.
3. **Transcripts filed through Documents.** That form keeps accepting them without a consent
   record.
4. **Confidential notes.** What is approved keeps the notes' sensitivity (migration `0034`).
   Decisions, positions, commitments, resolutions and agenda items raised from them are
   filtered by the reader's clearance.

Records typed in by hand still start readable by the whole workspace, as before.

**What P6-C keeps.** Each edit to a proposed decision or an open commitment needs a reason, and
`record_correction` (migration `0035`) keeps it with the author, the time and the old and new
values. The product can add to that table but not change or delete from it. Edits made before
`0035` have no such entry. An approved decision is still replaced, never edited.

**What P6-E adds.** Attendance (`meridian/attendance.py`, migration `0037`): a person says for each
board member or guest whether they were in the room, online or absent; nobody is taken to have come
because they were invited, and a missing name means nobody has said. A change needs a reason and keeps
the old value. Corrected notes are a new document that keeps the consent record and says what it
corrects; the old notes stay readable, with what was approved from them, and what somebody already
decided on is not asked about again. Notes can be corrected after a meeting is closed. A suggested
decision can then no longer be approved, but an action still can.

**Closing the loop in the app (2026-12-25 audit).** Minutes and resolutions can now be written,
finalised, voted on and replaced from their pages, not only through the API. A People page holds
the board, and shows founders and admins who can sign in; a new company can create its workspace
on the first screen. A deferred decision is taken up again as a new, linked decision and keeps its
own outcome (owner decision, 2026-07-27). Answers say when a source has been replaced by a newer
version. `store.approve()` changed by one word, at Devguru's direction: it handed Neo4j a workspace
id the driver refuses, so approving a duplicate name, or any fact from the command line, failed.

**Settled, from P6-B.** FR-LIVE-01 asks that a presenter need no separate file tool, and the meeting
view could only list the pack's documents by title. Devguru decided on 2026-12-26 that a document's
text opens to whoever is cleared for the document and for every passage of it (ADR-020, #339).

## P6.5 — Ready for a first founder

Added 2026-12-27 at Devguru's direction, after P0 to P6 were compared with the PRD. It sits between
P6 and P7 and is not one of the 13 counted phases. A, B, C, D and F are built; E waits for both
maintainers, who answer [the questions here](docs/proposals/2026-12-27-p6-5-invitations-and-usage-numbers.md).
Built is not accepted.

**Goal:** A founder can start alone, with their own files and their own board.

| Checkpoint | Work | Before P6.5 |
|---|---|---|
| **P6.5-A** (built) | Upload a file (PDF, DOCX, TXT, Markdown, VTT) on the Documents page | The page takes pasted text only; the engine already reads these formats from the command line |
| **P6.5-B** (built) | Join by invitation (ADR-021, which amends ADR-011; both maintainers agreed). We invite the first founder of each company from the command line until the pilot | A new person had to be added to the database by hand, and IDs were copied between people |
| **P6.5-C** (built) | Company profile: stage, industry, time zone, how often the board meets | Only a name is stored |
| **P6.5-D** (built) | User profile a person can edit: name, job title, time zone; the company's name in Settings | Shown, not editable; Settings shows only the workspace ID |
| **P6.5-E** | Basic usage numbers (PRD §14): who opened a pack, preparation time, whether an answer helped. Never board content | Publishes are recorded, reads are not. **What is recorded about a person, and how they are told, is for both maintainers to decide first** |
| **P6.5-F** (built) | Default privacy level for new documents and meetings (FR-WS-01) | Not built |

**How P6.5-A reads a file.** Three steps, each only when the one before it is not enough:

1. **First version: the readers the engine already has, no OCR and no vision model.** They read the text
   inside a DOCX or a PDF made on a computer. A scanned page comes out empty, a chart is skipped, and a
   PDF table can lose its rows and columns. So the page names every page it could hardly read ("Page 4
   looks like a picture"), and shows the extracted text before it is saved. **Built 2026-12-27**
   (`meridian/files.py`). The file itself is not kept, only its text.
2. **Later: OCR for scanned pages**, on our own server, if founders do upload scans.
3. **Last: a vision model for charts.** It can misread a figure, and the quote check would still pass,
   because it compares with the model's own text. So a person checks that text against the page before
   it is saved. Unless we run the model ourselves, pages also leave for another company, which is a
   privacy decision for both maintainers.

**What P6.5-F covers.** New documents and meeting notes start on the level the company chose. A meeting
has no privacy level of its own, so there is nothing for a new meeting to inherit: giving it one would
change who sees which meeting, and that is a decision of its own.

**Smaller gaps, to place here or in P7:** meeting objectives and a list of who is invited
(FR-PLAN-01); dismissing a pack review finding with a reason (FR-PLAN-05); printing or downloading
packs and minutes.

**Exit:** a founder nobody helps can join, describe the company, upload a real file, invite a board
member and publish a pack; usage numbers hold no board content; access checks do not regress.

## P6.6 — Works for a whole team at once

Added 2027-01-01 at Devguru's direction. It is not one of the 13 counted phases. It must be accepted before
Meridian is pitched with a live demo, so it can run beside P7. Nothing below is built unless it says so.

**Goal:** 5 to 10 people of one company use Meridian at the same moment, and it works properly for all of them.
The design must also allow 20 to 30 people by adding server processes, without a rewrite.

**Already there:** the server answers requests side by side, database connections are reused, each company sees
only its own records, and two people who edit one record get a warning instead of a lost change. Since
#348, no database connection is held while the AI works (24 questions at once,
all answered, with a made-up slow model).

| Checkpoint | Work | Today |
|---|---|---|
| **P6.6-A** Load test | A script that plays 10 people: they open pages, ask, upload, approve and edit at once. First, because it shows which of the rest matters most | No load test exists |
| **P6.6-B** AI capacity | A provider plan that takes at least 5 requests at once; a limit on requests sent at once, shared fairly between people; a wait line that tells the person they are waiting; a retry when the provider is busy; a second provider if the first is down | The number of AI requests at once depends on the plan, and nothing chooses who goes first |
| **P6.6-C** Job queue | Reading documents and notes becomes a job in a Postgres table, done by a separate worker. A job survives a restart, runs once, is tried again a few times, and shows its state. It carries its company and is checked again when it runs | It runs inside the API process |
| **P6.6-D** Shared store | Question limits, remembered AI replies and the AI wait line move out of one process's memory. Replies stay kept per person and for an hour | Each process would have its own, so two processes would allow twice the questions |
| **P6.6-E** Several processes | Two or more API processes, and a limit on database connections for all of them together. Needs C and D | One process, on purpose |
| **P6.6-F** Seeing trouble | Error rate, slow requests, length of both wait lines, AI failures, and a message when one is too high | Request times are in the log only |
| **P6.6-G** Demo that cannot surprise us | A host that does not sleep, a company with made-up data that one command resets, a rehearsal with 10 people the day before, a recorded video as a fallback | The public demo shows the older look |

**Postgres first, Redis only if measured.** Both the queue (`FOR UPDATE SKIP LOCKED`) and the shared store can
live in the Postgres we already run, which is enough for this size and is one service fewer to keep alive.
Redis is added when P6.6-A shows that Postgres is the limit.

**Tests**

| Test | Where | Passes when |
|---|---|---|
| 10 people for 10 minutes, made-up model | Short version in CI, full one before a release | No failed request; 95 of 100 page reads under 0.5 s |
| 5 questions at the same moment, real model | By hand, before each pitch | All answered; 95 of 100 show their first step within 1 s and first words within 10 s |
| Two companies under load | CI | Neither ever receives a record, answer or job of the other |
| Ten people edit one record | CI | One wins, the others are told; nothing is lost |
| The worker is killed in the middle of a document | CI | The job ends once: nothing missing, no fact twice |
| Somebody loses access while their job or question waits | CI | They get nothing they may no longer read |
| The AI is down, slow, or refuses for too many requests | CI | A clear message; the rest of the app stays fast |
| Two processes share the limits | CI | The question limit is the same as with one |
| 30 people | By hand, in P11 | Recorded: what gives way first, and at what number |

The times are proposed bars, not measurements. P6.6-A measures them first, and both maintainers then agree on them.

**Exit:** every test above except the last passes, and a rehearsal with 10 real people on the demo host ends
without help from us. Results are written with their commit.

## P7 — Decisions, minutes, and memory review

**Goal:** Make every completed meeting a trustworthy institutional record.

**Work:** deliver decision review/detail, citations, positions, supersession, draft/final
minutes versioning, proposal/quarantine review, timeline, filters, and source drill-down.

**Built and merged 2027-01-02 (#350), not accepted** (migration `0040`; the exit gate needs a maintainer who did not build it):

| Part | What a person can do now |
|---|---|
| Decision page `/decisions/[id]` | See one decision whole: outcome, who recorded it and when, topic, approval asked for, owner, effective date, rationale, positions, evidence, what it replaced and what replaced it, its resolutions and commitments. What nobody recorded says so |
| Evidence | Attach the exact words of a document. The server finds them in the text or refuses. Only readers cleared for the whole document see them, and the others see how many there are |
| Search and filters | By words, topic, meeting and status, newest meeting first |
| Positions | Record who stood where from the app. Before, only approved meeting notes could |
| Minutes | Draft them from the meeting's records, using only what everybody here may read. A correction can say why |
| Proposal review | Give a reason for a rejection, see what was rejected, bring it back |
| Immutability | The database itself refuses to change a settled decision, its positions, or final minutes |

Approving several facts at once (FR-DEC-04, "controlled batches") was decided and built in P8.5.

**Exit:** a founder can reconstruct decision/rationale/stakeholders/evidence/reversal;
published minutes/decisions are immutable versions; research quality and RBAC do not regress.

## P8 — Resolution policy and decision-to-execution bridge

**Goal:** Convert approved decisions into accountable work while respecting legal scope.

**Work:** finalize voting/e-signature policy; create commitments with owners/deadlines/
statuses; add confirmed task/notification adapters with retries/reconciliation; report work
in the next meeting.

**Built and merged 2027-01-02 (#351), not accepted** (migration `0041`; the exit gate needs a maintainer who did not build it):

| Part | What a person can do now |
|---|---|
| Work for every passed decision | See which passed decisions have no work yet, add it, or say why none is needed. New work lifts that reason |
| Your commitments | On the dashboard: own work that is overdue, due soon, blocked, changed by somebody else, or whose decision was replaced, and why it is listed. The company sets how many days ahead is soon |
| Reminders and tasks | Send the owner an e-mail, or the work to one other system. The exact words are shown first and nothing goes before "Send this". Retried safely, and every try has a state a person can read. **Both are off until somebody sets them up** |
| Next meeting | What changed in the work since the last meeting, and each open item with its decision and last update |
| Policy | `docs/resolution-policy.md`: what a vote here means, what is not supported, and what must be true before e-signatures |

Reminders are never sent by themselves: the rules say a person approves every message that leaves. A real mail
server and a real task system, both on one laptop, were tried in P8.5; no hosted one has been.

**Exit:** execution-required decisions have commitments or a recorded exception; external
delivery is confirmed/idempotent/observable; informal actions, commitments, and resolutions
remain distinct.

## P8.5 — Issues found while building P7 and P8

Added 2027-01-02 at Devguru's direction, merged the same day (#352). Not a counted phase. Everything found on the way that did not belong in
the pull request of its phase is listed here, then fixed in one branch of its own.

| # | Issue | State |
|---|---|---|
| 1 | Approving several facts at once (FR-DEC-04). The rules said one at a time, because each approval writes to the memory | **Decided by Devguru, 2027-01-02: the person chooses. Built.** One, or several they ticked. Nothing is ticked for them, each fact is still approved and recorded on its own, and one that cannot be approved does not hold up the others |
| 2 | `/api/ask` answers from documents and approved facts, not from the decision records. A question about a decision that is in no document finds nothing | **Fixed.** The assistant already found such records by their words, without the AI, and hid them once the AI said it had nothing. They now stay. The AI itself still does not read them, which would change the frozen engine |
| 3 | The meeting page reads every resolution of the company to show those of one meeting | **Fixed**, the list takes a meeting |
| 4 | The search over decisions worked out the words of all of them each time | **Fixed**, `0043`: 181 to about 25 ms in the big made-up company (`docs/performance.md`) |
| 5 | Work can hang on a decision the board has not passed yet, and nothing on the work says so | **Fixed.** Open work says when its decision has not passed, was deferred, turned down, withdrawn or replaced |
| 6 | A director cannot report progress on their own work: only editors write | **Decided by Devguru, 2027-01-02. Built.** A director may add an update to work their own seat owns, and move its status. They cannot cancel it, change it or send it |
| 7 | The assistant's form for an outcome has no effective date, and a decision added from the assistant or from a commitment has no owner field | **Fixed** |
| 8 | No calendar file for a meeting or a due date | Not asked for by any phase. Left out |
| 9 | The mail channel needs STARTTLS or a plain connection. Port 465 (TLS from the first byte) is not supported | **Fixed** |

**First deep audit, 2027-01-02.** Four readers, each with an area of its own. They found nothing that showed somebody what they may not see.

| # | Found | State |
|---|---|---|
| 10 | Deleting a meeting deleted its settled decisions and final minutes with it, and the application's database role had the right to. No screen or route did | **Fixed**, `0042`: the application can delete from three tables only, none of them the record |
| 11 | In the database, a position could be moved off a settled decision | **Fixed**, `0042` |
| 12 | A task whose answer came too late could be made twice in the other system | **Fixed.** It is unclear, not failed, and keeps its key |
| 13 | A reminder went to a director who had left | **Fixed** |
| 14 | A mail server's "try again later" counted as a refusal | **Fixed** |
| 15 | A server that answers one byte at a time held up every other company's messages | **Fixed**, a minute at most |
| 16 | Drafted minutes carried the day in Greenwich, not the company's | **Fixed** |
| 17 | An empty line copied from `.env.example` stopped the API from starting; the hourly limit could be passed by sending at once; what waited when a channel was switched off waited for good; a title could read differently in the mail than in the preview; work changed by a colleague's update was not listed | **Fixed** |
| 18 | Nine rules had no test that fails without them | **Tests added** |
| 19 | The commitments list could go empty when the filter was changed within four seconds of a send; buttons were offered that the server always refuses; a rejected fact did not show in the open list of rejected ones; the keyboard lost its place after "Not yet" | **Fixed** |

**Second deep audit, 2027-01-02.** Four new readers: the older half of the product, the first audit's
fixes, the older screens, and how facts reach the memory. Nearly every finding came with a test that failed.

| # | Found | State |
|---|---|---|
| 20 | Renaming a meeting could move it back to the day it had before somebody else moved it | **Fixed.** Only what was changed is sent, and the conflict box shows the time |
| 21 | After "Someone else changed this", a second Save overwrote their version of the company profile | **Fixed** in the form that every record uses |
| 22 | One of two board members with the same name could overwrite the other's position | **Fixed.** Refused until one of them has an initial |
| 23 | A task marked unclear could get stuck for good when the person who confirmed it had left. The fix of 12 caused this | **Fixed.** Somebody who looked can say it is not there. Two clear refusals are no longer a doubt |
| 24 | A name shared by an open and a hidden thing showed a reader that the hidden one exists, on the memory page | **Fixed.** Such a name needs a passage the reader may see |
| 25 | When an approval broke off halfway, the fact could then be rejected although the memory already told it | **Fixed.** It must be approved to finish |
| 26 | Removing somebody left a waiting request for them, and signing it let them back in | **Fixed.** Removing them or giving them a role closes it |
| 27 | A meeting that runs past midnight where the reader is could not be edited | **Fixed** |
| 28 | Two open invitations could carry one name; the number of facts to approve was wrong past 50; six pages did not read again after the assistant saved; a new document stayed "being read"; removing somebody twice was recorded twice; a waiting fact did not say that its document was replaced | **Fixed** |
| 29 | One approved relationship is written to every thing of that name, whatever its type. Counted on 2027-01-02 in what a real model suggested for the demo: 3 of 62 names came with two types, each pair from one passage of one reply, and 5 of 57 relationships touched such a name | **Partly. Decided by Devguru, 2027-01-02.** The review page and the assistant say when a name waits, or is already approved, under another type, and a person can keep one. "Select all" leaves such names out. What was approved before stays as it is, and the frozen engine still matches by name alone. [Options](docs/proposals/2027-01-02-closing-a-document-and-shared-names.md) C, types in the extraction, if the count grows |
| 30 | A document filed at too low a level could not be closed | **Decided by Devguru, 2027-01-02. Built**, `0045`. A founder or an admin raises the level, with a reason. Passages, the facts they prove, questions about names and newer versions close with it, and the database refuses to lower a level. Older versions, and decisions and work written from it, keep theirs; the page names those to check. Open: an approved fact that is simply wrong still cannot be withdrawn |
| 31 | A board member who is renamed while a decision is open can be given a second position on it, because positions are kept by name | **Fixed**, `0044`. Two people with one name each have a position now as well, so 22 no longer needs an initial |

**Third deep audit, 2027-01-02.** Five readers: the newest code, people and access, the screens, the cycle from meeting to
minutes, and how documents reach the memory.

| # | Found | State |
|---|---|---|
| 32 | A tab left open on one company wrote into another, when the person had changed company or account in a second tab | **Fixed.** Every request says which person and company its page was drawn for, and the server refuses one that does not fit the session |
| 33 | A new position could land on somebody with the same name, in a decision that was open before 31 was fixed | **Fixed.** A position kept by name is a member's only if nobody else ever had that name |
| 34 | A decision lost the link to its replacement when the replacement was deferred | **Fixed.** The link stays, and another replacement can be proposed |
| 35 | Forty documents being read at the same time stopped the whole API from answering | **Fixed.** Reading has threads of its own (`meridian/api/later.py`) |
| 36 | A Word file lost words that were added with tracked changes, and words inside form fields | **Fixed.** Headers, footnotes and text boxes are still not read, and the form says so |
| 37 | The assistant took questions for orders: "Anything to do before the meeting?" opened a commitment form | **Fixed**, with the phrases as tests |
| 38 | Two packs for one meeting; a closed meeting offered as the next one to prepare; a vote offered to members who may not vote; two suggestions from one note counted as one; a changed role that showed only after a reload; an unnecessary second database connection | **Fixed** |

**Real systems, 2027-01-02.** The product was run against a real login provider (Keycloak), a real mail server (Mailpit), a real
task system (Vikunja) and a real hosted AI model (`openai/gpt-oss-120b` at Groq, free plan), on one laptop, with made-up data. AI
testers used them. They are not founders, and nobody outside the project took part.

| # | Found | State |
|---|---|---|
| 39 | Nearly every sign-in that went wrong ended on a page of raw program text, with no way on: no account, two tabs, the Back button, login service down | **Fixed.** Each ends on the sign-in screen, which says what happened and what to do |
| 40 | Somebody signed in to the login provider with the wrong account could not change it | **Fixed.** "Use another account" signs out there as well |
| 41 | After Sign out the login provider still knows the person, so the next one on a shared computer gets in without a password | **Partly.** The screen now says so and offers to leave that too. Whether Sign out should always do both is for both maintainers: it would also sign people out of other applications |
| 42 | The link in a reminder forgot its page when the reader had to sign in first | **Fixed** |
| 43 | Reminders had no date, which spam filters count against a message, and 229 of 2,000 made-up subjects in mixed scripts arrived changed | **Fixed.** 0 of 2,500 with the new way |
| 44 | A task tool that answered without a task number was asked five times, so it could have made five tasks | **Fixed.** It is unclear at once. What a task tool must answer is now written down (`docs/task-webhook.md`) |
| 45 | A wrong mail password read as "the mail server refused the message", and nobody running the product was told | **Fixed**, and logged. A final refusal is no longer tried five times |
| 46 | "Waiting to be sent" did not say why; a task without a secure link showed no number; an address such as `Ana <ana@b.com>` was saved and failed later | **Fixed** |
| 47 | An invitation that was accepted and then left caught the next person who signed in | **Fixed** |
| 48 | The sign-in of somebody whose login was deleted and made anew has no way back | For whoever runs the product: a command that connects the new login. Not built |
| 49 | A copied sign-in cookie works until it runs out, at most 24 hours, also after Sign out | For both maintainers: it needs a list of ended sessions on the server, read with every request |
| 50 | A reminder does not say who sent it | Left out. It is one more personal fact in an e-mail; say if it is wanted |
| 51 | Minutes drafted from the records said "No decisions are recorded" when there were decisions that not everybody may read, and could be made final that way | **Fixed.** They say that such decisions are on record and not written here |
| 52 | What is recorded from notes filed as Internal never reaches the minutes, because everybody in the workspace reads minutes | For both maintainers: give minutes a level of their own, or let a person choose what a decision's level is when they approve it |
| 53 | No screen could put a document into a board pack unless something outside the product had assigned it to the meeting. An empty pack was "Nothing to fix" | **Fixed.** The pack offers every document on file, and says when it is empty |
| 54 | "What do I owe the board?" was answered by the AI from old notes, wrongly | **Fixed.** It lists the reader's own open work, from the record |
| 55 | A founder could not be given work until they put themselves on the board list, and nothing said so | **Fixed**, with a link where the owner is chosen and as a first step. Adding a founder by itself was left out: not every founder sits on the board |
| 56 | A new company's dashboard said "All clear" and gave nothing to begin with | **Fixed.** Three first steps, each gone once it is done |
| 57 | A drafted meeting could only be scheduled through the calendar's edit form; a meeting could be started or ended days early without a word | **Fixed.** A button, and a warning with the date |
| 58 | "Nothing is on record yet" stood there after eleven approved facts; "Approve both names first" named neither; an answer's sources could not be opened | **Fixed** |
| 59 | The same meeting is approved twice: its suggestions in Notes, and then its names and facts for the memory | Open. Only real founders can say whether that is worth their time; the pilot must ask |
| 60 | An answer gave a reason that no source gives ("after reviewing cash and runway") | Open, for the quality work in P9. The words come from the model, and the frozen engine checks that each sentence has a source, not that it says no more than the source |
| 61 | After their session ended, a director on a new phone was asked for the company's ID, which they cannot find | **Partly.** Settings shows a sign-in address that carries it, and links in e-mails carry it too. A list of one's own companies after signing in would be simpler. It was refused on purpose in P3, so it is for both maintainers |
| 62 | Investors and observers read nearly everything typed by hand: reasons, named positions, votes, minutes. Such records have no level of their own unless they come from restricted notes | For both maintainers, with 52. The invitation said "reads public records"; it now says what they really read |
| 63 | A director whose login was not connected to a seat found no buttons and no reason | **Fixed.** They are told, and People marks the seat |
| 64 | A director's home page listed a founder's chores, and neither the open votes nor the decisions that waited for their position | **Fixed.** Both come first, and the chores are gone. Prepare has the pack at the top |
| 65 | Work that is open cannot be reported as done in one step | The rule is from P2, and on purpose. The form now says to save it as in progress first. Whether to drop the rule is for both maintainers |
| 66 | A corrected figure was answered with the old one, 1 time in 3: the passage of the replaced notes was found too, and the model preferred it | **Partly.** An answer that cites only replaced documents now says so. Leaving replaced passages out when the newer one was found is a change to the frozen engine: for both maintainers, with the measured baseline |
| 67 | A decision on record vanished when the AI said that the documents hold nothing about it. Row 2 was only half fixed | **Fixed.** The record shows under every answer that cites nothing |
| 68 | "Sources" listed everything that was looked through, a confidential title among it, under an answer that used none of it | **Fixed.** Only what the answer cites. The reader was always cleared for it; a screen is often shared |
| 69 | After a second, successful reading the list still said that passages could not be read | **Fixed.** The rows are kept and no longer listed |
| 70 | When notes are corrected, what was approved from the old ones stays as it was, and nothing on the decision says so | **Fixed.** Nothing changes by itself. The history of the decision or commitment says that the notes were corrected, and to check |
| 71 | One "too many requests" from the AI provider ends a reading or an answer at once | Open, P6.6-C: reading becomes a row that a worker takes up again. Until then a person presses "Read again" |
| 72 | A later decision that reverses an earlier one got a new name in the memory instead of the old one's | Open, for the quality work: the extraction prompt is frozen |

The AI gave 14 answers: 12 right, 1 wrong (66) and 1 that missed the board's own record (67). Nothing above a reader's level
was shown, and an instruction hidden in a document was not followed. That is a walk-through, not a measurement.

**Fourth deep audit, 2027-01-02.** Five readers on the whole of P8.5, before its merge. Two of what they found showed more than they
should after a document was closed (73 and 74).

| # | What | Where it stands |
|---|---|---|
| 73 | After a document was closed, two names that had been approved as the same went on showing the name that only the closed document holds | **Fixed.** The link between them closes too |
| 74 | The search for look-alike names, running while a document closes, could save a sentence of it at the old level, for good | **Fixed.** The list asks the passages themselves, every time |
| 75 | A replacement is put off, another is proposed and refused, and the first is approved after all: the old decision stayed in force beside it | **Fixed.** The first gets its place back |
| 76 | One sentence of the notes gives two suggestions and one is decided. After the notes were corrected, the undecided one was gone and the decided one came back | **Fixed.** They are told apart by what they say |
| 77 | A link in an e-mail about one company showed the other, to somebody signed in there | **Fixed.** They are asked, and nothing switches by itself |
| 78 | A login whose token is refused (a wrong clock, for example) ended on a page of program text | **Fixed.** |
| 79 | Closing a document while the memory was down answered with an unknown error; and the page did not name what was written from its newer versions | **Fixed.** |
| 80 | Two people of one name had positions nobody could tell apart, and one could be shown with the other's words | **Fixed.** Their organisation or role stands beside the name |
| 81 | Words in a table inside a table of a Word file were left out without a word | **Fixed.** |
| 82 | Directors lost the button to read the pack while a new version was being written, and read "All clear" when their votes could not be read | **Fixed.** |
| 83 | Smaller ones: facts turned down stayed ticked; a finished meeting did not show new work until a reload; the first steps of a new company vanished after one; "Add pricing to the board" opened People | **Fixed.** |
| 84 | An answer that is being written holds one of the threads that answer requests. Sending had the same flaw | Sending is **fixed**. Answers: P6.6, it takes about 40 at once |

**Fifth deep audit, 2027-01-02.** Four new readers: the fixes of the fourth, the screens nobody had read, every route and what it joins,
and speed. They also found that two of the new tests could not have worked; CI said the same.

| # | What | Where it stands |
|---|---|---|
| 85 | Recording somebody's position again, on a decision that more people can read, opened a position that had been closed | **Fixed.** It keeps the higher of the two levels |
| 86 | When the answer to "Send this" was lost, the page said "not sent". A second press could send the same reminder twice | **Fixed.** It says that it may have been sent, and looks |
| 87 | "Send again" on a failed sending used the old words, also when the date or the owner had changed since | **Fixed.** It is refused, and a new one shows the words first |
| 88 | "Keep my changes" on a meeting could ask the same question for ever, or call a save failed that had worked | **Fixed**, but only after a second try: see rows 96 and 97 |
| 89 | A pair of names that somebody else had settled stayed on the page, with "the pair is still waiting" | **Fixed.** |
| 90 | "Copy reminder" put the title of restricted work into a message, which the e-mail never does | **Fixed.** It names nothing then |
| 91 | A director's home page loaded every decision of the company to count the open ones | **Fixed.** It asks for the open ones |
| 92 | A question whose answer cites nothing read the whole record twice | **Fixed.** Once |
| 93 | Twenty names approved one by one compared all names twenty times, side by side | **Fixed.** One comparison at a time for each company, and one more for what came meanwhile |
| 94 | Smaller ones in the fixes of the fourth audit: choosing a third company hung; a director whose seat was not known yet still read "All clear"; "Nothing was closed" was not always true | **Fixed.** |

**Tried in a browser, 2027-01-02.** Four testers used the whole product in Chrome as a founder, an executive, a director, an investor
and an observer, with a made-up company and a real chat model. No page failed, and nobody saw anything above their clearance.

| # | What | Where it stands |
|---|---|---|
| 95 | A meeting could not be cancelled anywhere: the calendar sent people to the meeting's page, which had no button | **Fixed.** It says first what cancelling closes |
| 96 | Two people changed one meeting: the second was told to open it again, and found the old one there. The server and the page did not agree on the words of that refusal | **Fixed**, and a test now reads the server's own words |
| 97 | A meeting saved while the answer was lost was called failed | **Fixed.** What is on record decides |
| 98 | No page said which company somebody is in, and a link to a company that is not theirs was called "another of your companies" | **Fixed.** The name is in the side menu, and the question names the one they are in |
| 99 | A decision said "Later replaced by" and, under it, "nothing has replaced it" | **Fixed** |
| 100 | Somebody who may not read the documents or the facts was told that there are none, was told to approve facts, and was offered "Chase" and "Prepare" | **Fixed** |
| 101 | The invitation said that an observer reads "everything not restricted". They read public documents only | **Fixed.** What they read of hand-written records is row 62 |
| 102 | Marking somebody present moved the row, and a second click marked the next person | **Fixed.** The list keeps its order |
| 103 | On "Facts to approve" a long document name, and a label, ran over the fact | **Fixed** |
| 104 | Nobody was warned that an outcome was being recorded for a meeting still to come | **Fixed.** A warning, not a ban |
| 105 | An action in corrected notes could be recorded a second time without a word | **Fixed.** A warning. It does not find the first one |
| 106 | A reminder that cannot be sent had no button and no reason; "Approve" on a suggestion was grey without one | **Fixed** |
| 107 | Two people read different totals of names and connections, because another name for the same thing was counted for one of them | **Fixed** |
| 108 | Smaller ones: a published pack offered to add documents; two choices that looked the same; one name listed twice; "Nothing on record" after names were approved; "Decided at this meeting" over what was not; a second invitation that stops the first; a source link that could never be opened; "1 could not be" without its name | **Fixed** |
| 109 | After a meeting was cancelled, its open decisions could still be passed, and the meeting itself could still be edited | **Fixed**, on the server too. An open decision can be deferred or withdrawn |
| 110 | "Read before a meeting" counted meetings with nothing to read, and a meeting's page said "no decision" to somebody who may not see it | **Fixed** |
| 111 | A very long company name broke the "Choose a workspace" question and the side menu | **Fixed** |
| 112 | Two people of one name looked the same when an owner was chosen and in the list of who was there | **Fixed.** Their organisation and role are added |
| 113 | A decision whose replacement stands only in a document can still be replaced by another | **Left on purpose.** Only a person says what replaced it |

## P9 — Product quality gates and operations

**Goal:** Establish production-scale test and operating discipline.

**Work:** make research benchmark regression gates; add model/prompt/ontology review,
metrics/tracing, latency/error monitoring, integration-failure tests, accessibility audit,
and load baselines (they start in P6.6-A). Extend the usage numbers of P6.5-E to the outcome measures of PRD §13, which
P12 reads. Measure how the planner finds names in a memory far larger than the demo's (PRD §11,
Scalability).

**Exit:** claims have reproducible evidence; model changes require reviewed comparisons;
operations detect provider, access, latency, and delivery failures.

## P10 — Cross-module context and strategic intelligence

**Goal:** Use authorized operating data without ungoverned automation.

**Work:** add finance/CRM/HR/product read adapters with source precedence and timestamps;
provide cited KPI summaries, recommendations, risk/staleness/contradiction signals, aliases,
and abstention.

**Exit:** every result names source/time/scope/authorization; recommendations are measured,
reviewable, and abstain safely; none causes external/permanent action without confirmation.

## P11 — Production readiness

**Goal:** Prove safe operation for confidential board workflows.

**Work:** complete deployment, isolation, alerts, backup/restore, DR, support, incidents,
security/privacy review, penetration tests, accessibility, load tests for 20 to 30 people
on the server processes of P6.6, and outage exercises. Decide with those numbers whether to run our own AI model.

**Exit:** readiness review approves requirements; restore/incident drills succeed; supported
integrations and legal/jurisdiction limits are published truthfully.

## P12 — Controlled pilot and launch decision

**Goal:** Validate Meridian in real founder workflows before broad release.

**Work:** onboard a defined pilot, record preparation-time baseline, train users, collect
consent, support three board cycles, capture feedback/trust incidents, and review outcomes.

**Exit:** pilot cycles are completed; PRD measures are recorded (preparation and retrieval
time, record completeness, execution continuity, adoption); launch has documented go/no-go,
known limits, and post-launch owners.

## Definition of initial product completion

Meridian reaches initial production scope when an authorized founder can prepare a meeting,
publish a permissioned pack, use cited history during discussion, review source-backed
decisions/minutes, create and track reviewed commitments, retrieve history later, and prove
that no caller can access material outside their authorization. The workflow must be
versioned, auditable, observable, accessible, reproducible, and validated in the pilot.
