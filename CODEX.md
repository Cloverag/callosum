# CODEX.md — Callosum / Meridian, for an agent reading this repository cold

**Purpose of this file.** You are an AI coding agent about to work in this repository.
This file tells you what the system *is*, what the code *does*, what is already
*built*, what is *frozen*, and what the honesty rules are. Read it before touching
anything. Where it states a number, it also states when and on what commit that
number was measured — do not carry a figure forward without its pin.

**Measured at** `f2e427b` on branch `eval/abstention-strata`, **2026-09-13**.
Static counts below are file/AST counts, not test-run results, and are labelled as such.

---

## 1. What this is, in one paragraph

Two things live in one repository.

**Callosum** is a research engine: a verified institutional-memory layer that answers
questions about an organisation's decisions and **structurally cannot fabricate the
answer**. Every relationship in its knowledge graph carries a verbatim quote that a
string-matching function located character-for-character in a source document. If the
quote cannot be located, the relationship never enters the graph — it is quarantined
with a typed reason.

**Meridian** is the product built on top: a board operating system for startup founders.
Prepare a meeting, publish a permissioned board pack, record governed decisions, turn
them into tracked commitments, retrieve the history months later.

The relationship is strict: **Callosum is the frozen engine, Meridian is the product.
The product never edits the engine.** (One exception, tenancy — see §7.)

---

## 2. The real-world problem

A founder three years and twelve board meetings in is asked:

> "Why did we reject Pricing Model B?"

The answer exists — spread across a Zoom transcript, a Drive deck, a Slack thread, an
email, and someone's memory. Reconstructing it takes hours, and the reconstruction is
unverifiable. Ordinary RAG over those documents makes it worse, not better: it will
produce a fluent, confident, *plausible* answer, and nothing in the pipeline can tell
you whether the model read it or invented it. For a board record — who proposed, who
dissented, what evidence, was it later superseded — plausible is worthless.

Callosum's answer: the model is allowed to propose, never to assert. Its proposal is
checked by a string search, not by another model's judgement. What survives is memory;
what does not is a quarantined research datum.

Second real-world constraint: **an investor and a founder ask the same question and must
get different answers.** Compensation figures, legal exposure, and cap-table detail are
sensitivity-tiered. The filter runs *before* retrieval, in SQL and in Cypher, so
restricted content is never fetched, never ranked, and never sits in memory beside the
prompt.

---

## 3. Architecture

```
                    ┌──────────────── INGEST ────────────────┐
 document file ───► load → hash-dedupe → chunk (true char    │
                    offsets) → embed (bge-m3, 1024-d)        │
                    └────────────────────┬───────────────────┘
                                         │  one UUID per chunk
                    ┌────────────────────┴───────────────────┐
                    ▼                                        ▼
        ┌───────────────────────┐              ┌──────────────────────────┐
        │  POSTGRES 16          │              │  NEO4J 5                 │
        │  + pgvector           │              │                          │
        │                       │              │  (:Chunk {id})           │
        │  document             │◄── shared ──►│  (:Entity)-[:MENTIONS]-  │
        │  chunk + embedding    │    UUID      │  typed relationship edges│
        │  proposed_change      │              │                          │
        │  principal/membership │              │  tenancy lives in the    │
        │  ROW-LEVEL SECURITY   │              │  QUERY TEXT (no RLS)     │
        └───────────────────────┘              └──────────────────────────┘

           ┌──────────── THE WRITE PATH (the thesis) ────────────┐
           │  chunk text → LLM extract() → Extraction proposals  │
           │       ↓                                            │
           │  verify(): for each edge, locate(quote, chunk_text) │
           │       ├─ located    → proposed_change  (PENDING)    │
           │       └─ not found  → quarantine, typed reason      │
           │       ↓                                            │
           │  HUMAN approves  →  store.approve()  →  Neo4j       │
           │  AI autonomy for writes: NONE                       │
           └────────────────────────────────────────────────────┘

           ┌──────────── THE READ PATH ─────────────────────────┐
           │  question + Principal(clearance, workspace)         │
           │   → plan()            LLM extracts intent           │
           │   → vector_search()   SQL, clearance in WHERE       │
           │   → candidate_entities()  only from chunks the      │
           │                       caller was allowed to see     │
           │   → ground()          pick canonical seed, or abstain│
           │   → graph_search()    2-hop Cypher from seed,       │
           │                       clearance predicate repeated  │
           │   → fetch_chunks()    pull the passages that prove it│
           │   → _render()         answer + evidence + withheld N │
           └────────────────────────────────────────────────────┘
```

**Why two stores.** A chunk row in Postgres and its `(:Chunk)` node in Neo4j share one
UUID. So a vector hit can *traverse into the graph* ("this passage mentions Pricing
Model B → what else connects to it?") and a graph hit can *pull back the passage that
proves it* ("this edge says Priya opposed it → here is the sentence"). Neither store
does both alone. That bridge is the entire argument of the project, and the name — the
corpus callosum joins the brain's two hemispheres.

**Stack.** Postgres 16 + pgvector · Neo4j 5 · Python 3.12 + FastAPI + Typer ·
Next.js 16 + React 19 + Tailwind v4 · Keycloak (OIDC) · Alembic. LLM provider is
pluggable behind `llm.py`; defaults to Ollama Cloud (`gpt-oss:120b-cloud`) with bge-m3
embeddings, because *extraction quality is graph quality* — which model extracts is a
research variable, not an implementation detail.

---

## 4. What each file does

### `src/callosum/` — the research engine. **FROZEN** at tag `eval-baseline-v3`.

| File | Lines | Role |
|---|---:|---|
| `ingest.py` | 203 | Load, hash-dedupe, chunk with **true character offsets**, embed. Contains **`locate()`** — the load-bearing function of the whole thesis. |
| `extract.py` | 412 | Chunk text in, proposed graph mutations out. `extract()` calls the LLM; `verify()` re-checks every quote with `locate()` and splits into verified / `Failure`. Writes nothing to the graph. |
| `ontology.py` | 122 | The allowed entity and relationship types. Every type traces to a PRD use case; a type that cannot be justified does not belong. |
| `store.py` | 525 | Both stores. `pg()` opens an RLS-scoped Postgres connection; `neo()` the Neo4j driver. `queue_proposals()` writes PENDING rows; `approve()` is the *only* path from proposal to graph. The shared-UUID bridge is wired in `upsert_chunk_node()`. |
| `retrieve.py` | 622 | The read path in §3. `Principal` / `Evidence` / `Answer` dataclasses, `plan` → `vector_search` → `candidate_entities` → `ground` → `graph_search` → `fetch_chunks` → `ask`. Permission predicates are pushed **into** the SQL and Cypher WHERE clauses. |
| `graph.py` | 144 | Neo4j query gateway. Neo4j has no row-level security, so tenant isolation lives in the query text — this is a **bounded repository**: one method per query shape, **no raw-Cypher entry point**. Exists because defect class D-001 proved an open Cypher surface leaks across tenants. |
| `identity.py` | 358 | Who is asking, at what clearance, in which workspace. Clearance is derived from `membership.role` per workspace — never a global column, because a founder in one workspace may hold no membership in another. |
| `llm.py` | 453 | One interface (`structured()`, `text()`, `embed()`), two backends (Ollama, Anthropic). The pipeline never imports a vendor SDK. Makes cross-model comparison nearly free. |
| `conflicts.py` | 368 | Post-ingest **advisory** scan for alias pairs ("Raj" / "Rajesh" / "R. Malhotra"). Deliberately outside the frozen pipeline core. Produces nothing that reaches Neo4j without human approval. |
| `evaluate.py` | 1094 | Stratified evaluation: hybrid vs vector-only ablation, graph-entity recall, per-stage attribution, CSV log. The claim is directional, not an average. |
| `cli.py` | 793 | `callosum doctor / init / ingest-doc / pending / failures / approve / query / eval-mechanism`. |
| `config.py` | 102 | Pydantic settings; provider enum; embedding width is baked in and must match both providers. |

### `meridian/` — the product layer.

**Domain modules** (`meridian/*.py`) — one aggregate each, all workspace-scoped:
`meetings` (aggregate root) · `agenda` · `packs` (board packs) · `minutes` ·
`decisions` · `resolutions` · `commitments` · `board_members` · `documents`
(P4 intake, versions, quarantine) · `audit` (structured audit trail) · `prep`
(meeting readiness) · `workspaces` (bootstrap + membership admin) ·
`tenancy` (**fail-closed** workspace scoping — read this before writing any query).

**`meridian/api/`** — FastAPI. One router file per aggregate, plus `auth.py`,
`session.py` (same-origin httpOnly cookie), `deps.py`, `errors.py` (typed taxonomy),
`demo.py` (the public identity-selector, deliberately an impersonation endpoint — safe
*only* because that deployment serves fabricated minutes), `main.py`.
**78 route decorators** across the router files (static count at `f2e427b`).

**`meridian/migrations/versions/`** — **29 Alembic migrations**, head
`0029_workspace_bootstrap` (count at `f2e427b`). Forward *and reverse* are tested.
Notable ones you must not misread:
- `0003_enable_rls` — row-level security turned on.
- `0019_composite_tenant_fks` — 16 relationships across 14 tables rewritten to
  composite `(id, workspace_id)` keys. Reason: **Postgres validates foreign keys as the
  table owner, bypassing RLS**, so a single-column reference can link two tenants
  through a constraint neither can read across. Reproduced as an attack first.
- `0021_fix_composite_fk_cascades` — `0019` rewrote 16 keys but gave only 11 an explicit
  `ON DELETE`, silently changing cascade semantics. This restored them.
- `0024_document_version` — supersession, never mutation. A revision may **never lower**
  sensitivity.
- `0025_meeting_document` — a document assigned to a meeting as source material, the
  step *before* a board pack exists.

### `frontend/` — Next.js 16 app, **14 pages** (count at `f2e427b`)

`dashboard` `meetings` `prepare` `packs` `minutes` `decisions` `resolutions`
`commitments` `documents` `memory` (knowledge graph on React Flow) `calendar`
`entity-conflicts` `settings` `demo`.

The browser talks **only to Next**, which proxies `/api` and `/auth` to FastAPI,
because the session is a same-origin httpOnly cookie. Starting only the frontend is the
classic failure: every page loads and every panel errors, because `/api/...` resolves to
the Next dev server.

### Other paths

| Path | |
|---|---|
| `eval/` | `gold.jsonl` (**52 items** at `f2e427b`), `results-v2.csv`, `results.md`, `mechanism.csv` |
| `docs/TECHNICAL_OVERVIEW.md` | the full engineering write-up |
| `docs/findings.md` | running research log — **every experiment including the failures** |
| `docs/ARCHITECTURE_DECISIONS.md` | **18 ADRs** |
| `ROADMAP.md` | phase gates and what is deliberately deferred |
| `rules.md` | the governance rules; §2 withholding, §4 exit gates |
| `CONTRIBUTING.md` | the frozen-file list and the rule protecting it |
| `AGENTS.md` | agent-specific working rules — read alongside this file |

---

## 5. Progress — what is actually done

**Two tracks, counted separately and by different rules.**

| Track | State |
|---|---|
| Research engine (`src/callosum/`) | **14 / 14 checkpoints accepted**, frozen at `eval-baseline-v3` |
| Product (`meridian/`, `frontend/`) | **3 / 13 phases accepted** (P0, P1, P2) |

Research: R0–R7 complete, IG-1 baseline pin, R8–R12 implementation complete with the
live measurement recorded 2026-07-18, R13 handoff accepted at `6ed5ed5`.
**R12's finding is the interesting one:** a planned abstention algorithm was never
built, because the instrumentation showed candidate recall was already 100% and
traversal never failed once seeded. The measurement removed the reason for the feature.

Product:
- **P0** product contract — ✅ accepted
- **P1** security/tenancy/governance — ✅ accepted (through `p1.0.4`; the "blocked in
  Cypher" criterion was initially **unmet**, defect F2, closed by `p1.0.1`)
- **P2** durable domain + migrations — ✅ accepted
- **P3** authenticated API + app shell — 🧊 **FROZEN, not accepted.** Feature-complete
  through CP-E. Of three exit criteria one is met, one partial, one not met, because
  CP-F (states/rate limits/observability), CP-G (accessibility) and CP-H (the gate)
  were deferred by recorded exception (#93). It is not rounded up to accepted.
- **P4** workspace, members, source intake — 🟩 **IN PROGRESS.** Members, intake,
  versions and meeting assignment are all **built and merged**; the **exit gate has not
  been attempted**, and `rules.md` §4 says only an exit gate advances the count. So the
  product track stays at 3 of 13 despite the work.
- **P5–P12** — not started.

**Static counts at `f2e427b` (2026-09-13):** 532 commits · 29 migrations · 18 ADRs ·
64 backend test files, ~358 test functions by grep · 21 frontend test files ·
14 pages · 78 route decorators · 52 gold items · 19 files in the demo corpus.

**Run counts are older and are pinned, not carried forward:** the README's **786 backend
tests** and **290 frontend tests** are a *real run* on `8dd2d3d` (2026-08-24) — gated
suite against local Postgres 16 and Neo4j, and Jest with `tsc --noEmit` clean. They have
not been re-run at `f2e427b`. Do not restate them as current.

**Open work at `f2e427b`:** 4 open PRs (#218, #217, #215, #212) and 18 open issues.
The load-bearing ones: **#166 / #168** — audit coverage does not meet P4's exit
criterion, 32 of 43 mutating routes write no audit event; this is the blocker on the
P4 gate. **#203** — the gold set barely tests authorization; the eval numbers below are
stale against it. **#213** — a 2026-09-12 stress/security audit.

---

## 6. The measured claims, with their pins

The graph is not decoration on a vector store. Ablation holds corpus, questions and
traversal code constant:

| Configuration | Graph-fact recall on graph-dependent questions |
|---|---|
| Exact match only, no grounding | **38%** |
| Planner grounding enabled | **100%** |

Per-stage attribution — where retrieval actually fails:

| Stage | Result |
|---|---|
| Candidate recall — right entity offered | **100%** (21/21) |
| Entity grounding — correct seed chosen | **81%** (17/21) |
| Traversal — given correct grounding | **100%** |
| Grounding precision — abstain with no referent | **50%** (1/2) |

**All the loss is in one stage.** The bottleneck is named entity linking, not the graph.

⚠️ **Provenance, and why you must not quote these as current.** These come from
`eval/results-v2.csv`, most recent run **2026-07-20**, on a **29-item** gold set.
`gold.jsonl` holds **52 items** today. Seven questions in the set have never been
measured, and neither have the clearance items added in #204/#205. The last row's
denominator is **one item out of two** — the set now carries four abstention negatives,
so that row doubles its denominator the moment it is re-run. Tracked in #203.

---

## 7. Rules you must follow in this repository

1. **The engine is frozen.** `src/callosum/` is at `eval-baseline-v3`. Changing it
   changes what "verified" means and invalidates every measured number. There is a
   documented exception process in `CONTRIBUTING.md`. The one standing exception is
   **tenancy**, which is a security concern that had to reach into the core.
2. **`locate()` bounds the thesis.** An edge is verified *because its quote was located*,
   so what `locate()` accepts *is* the definition of verified. It tolerates whitespace
   reflow, case, and typographic-vs-ASCII glyphs — the ways a faithful quote's bytes
   differ — and nothing else. **A paraphrase is a fabrication.** Reflow is matched
   *within* a block and never *across* one, or a quote could be assembled from the end of
   one speaker's turn and the start of the next: text that appears verbatim in the
   document while never having been said by anyone. Widening `locate()` is a claim about
   the corpus and must be **measured**, not argued.
3. **No AI autonomy for writes.** Extraction proposes; a human approves. This is the
   project's answer to PRD Open Question #3.
4. **Never invent a number.** If a figure was not measured, render it as `—`, not as a
   plausible zero. Every figure in a document carries the commit it was measured on.
   Reconcile counts by *collecting the files*, never by arithmetic.
5. **`workspace_id` and `clearance` are never accepted from a client.** Enforced by a
   test that walks the generated OpenAPI schema and fails the build if either name
   appears anywhere, including nested in a request body or as a header. Code review is
   the wrong instrument: an endpoint taking a `workspace_id` filter looks entirely
   ordinary and the harm is invisible at the call site.
6. **Withholding discipline (ADR-018, `rules.md` §2 as amended).** Disclose a **count**
   when a reader would otherwise mistake a partial view for a complete one; **erase**
   when the collection makes no completeness claim. A published board pack claims
   completeness → it shows a count. `/documents` and quarantine are browse views → they
   erase. Never disclose a withheld **title**. `tests/test_withheld_discipline.py` fails
   any clearance-filtered collection that declares neither.
7. **Only an exit gate advances the accepted phase count** (`rules.md` §4). Shipped work
   is not an accepted phase.
8. **Concurrent agents work in this tree.** Check `git status` before committing.

---

## 8. Running it

```bash
docker compose up -d && docker compose ps      # Postgres + Neo4j healthy FIRST
uv venv --python 3.12 && uv pip install -e .
cp .env.example .env
ollama signin && ollama pull bge-m3

.venv/bin/callosum doctor                      # provider + both stores
.venv/bin/callosum init
.venv/bin/callosum ingest-doc data/demo/board_meeting_12_transcript.txt --type transcript --sensitivity 1
.venv/bin/callosum pending                     # proposed edges, lowest confidence first
.venv/bin/callosum failures                    # quarantined edges, typed reasons
.venv/bin/callosum approve --all
.venv/bin/callosum query "Why did we reject Pricing Model B?" --as Raj
.venv/bin/callosum query "What is Priya's compensation?" --as Marcus   # withheld
```

The web app needs **two** processes, and both `cd` first because `.venv/bin/uvicorn` is
relative to the repository root and the frontend is not:

```bash
# terminal 1 — API, from the repository root
.venv/bin/uvicorn meridian.api.main:app --reload --port 8000
# terminal 2 — web app
cd frontend && npm install && npm run dev      # http://localhost:3000
curl -s localhost:8000/health/engine           # check before loading a page
```

Two setup steps look like application bugs when skipped: the Alembic chain, and
`seed_demo_identities`.

**Verification:**

```bash
.venv/bin/callosum eval-mechanism                        # deterministic gate, no LLM
CALLOSUM_RUN_INTEGRATION=1 .venv/bin/python -m pytest    # real stores
cd frontend && npx jest && npm run build
```

Without `CALLOSUM_RUN_INTEGRATION=1` the suite selects the fast tier only. Run the gated
tier with the containers stopped and hundreds of tests fail on connection errors — the
failure *looks* like a broken build and is a missing database. **Killing a gated run
mid-flight skips teardown and leaves orphan workspace rows that later read as product
defects** (#184).

---

## 9. Limitations — state these, do not discover them

- **The corpus is entirely synthetic.** 16 authored documents about a fictional company;
  no real organisational document has ever been ingested. This is the largest threat to
  the results, and there is direct evidence it matters: a quote-location defect that
  would have silently dropped edges from every Windows-sourced document survived 461
  tests and a green evaluation gate, **because no file in the corpus uses CRLF line
  endings.** The corpus could not exercise the bug.
- **Accessibility is designed, not audited.** WCAG 2.2 AA was a hard floor during build;
  the verification checkpoint was deferred (#93). #211 is an open keyboard-path defect.
- **Grounding precision is 50%** — one item out of two, on a run now two months old. The
  weakest measured number in the project, and it is stated rather than buried.
- **CI runs the gated suite, and it is younger than most of the documentation.** It
  earned its place immediately by catching that migrations `0018`–`0020` shipped with
  revision ids longer than Alembic's `varchar(32)` and could never have applied. Two
  caveats: for its first days it ran the fast suite only and reported green while 26
  gated tests failed (#123), and the **mechanism gate is not part of CI** — that figure
  is still a local run.
- **Observed-tier numbers are a single run of a single model.** Multi-run stability has
  not been characterised.
- **The demo's identity selector is an impersonation endpoint**, deliberately. It is safe
  there and only there because that deployment serves fabricated board minutes and
  nothing else (`docs/deploy/DEMO_AUTH_SPEC.md`).

---

## 10. Provenance and ownership

The product requirements originate in an assignment by
[@Devguru-codes](https://github.com/Devguru-codes/meridian_pre_intern_work) — a PRD, use
cases and a static HTML mockup, no backend. This repository is the system that document
describes, plus the research engine underneath it. He is also a contributor; the
board-pack, decision and audit-event aggregates are among his work.

Ownership split in current sessions: the maintainer owns the **frontend** line, Devguru
owns the **backend** line. All sessions push through a shared `gh` credential, so a
comment's author is not evidence of who decided something.
