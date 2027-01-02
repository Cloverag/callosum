# Callosum contributor guide

> **Two agents and two humans work in this repository.** Read
> [`COORDINATION.md`](COORDINATION.md) first: it says which lane you own, which worktree is
> yours, and the rules that stop you from overwriting each other's work. Claim your work in
> its ledger before you start. Ownership of the backend lane is set by
> [`rules.md`](rules.md) §5, which `COORDINATION.md` must not contradict.

## Purpose and current state

Callosum is an institutional-memory prototype for startup decisions. It ingests source
documents, creates **verified** graph proposals, requires a human to approve each
proposal, and answers questions with a hybrid of vector retrieval and graph traversal.
The two stores are deliberately coupled: Postgres owns documents, chunk text,
embeddings, RBAC, history, and the approval queue; Neo4j owns entities and their
relationships. A `chunk.id` UUID exists in both stores and is the bridge between them.

The repository is a Python 3.12 CLI application **and** a FastAPI product API with a
Next.js frontend. The research track (R0–R13) is closed and frozen at `eval-baseline-v3`;
the product track has P0–P5 accepted, the last two (P3 and P5) on 2026-12-23
(`docs/reviews/2026-12-23-p3-gate-packet.md`, `docs/reviews/2026-12-22-p5-gate-packet.md`).
P6, P7 and P8 are built and merged, and none is accepted: P6 misses its quality bar, and each needs the signature of a
maintainer who did not build it. Evaluation has a deterministic seeded graph,
while normal ingestion/extraction remains model-driven. See `ROADMAP.md` and `phase.md`
for authoritative status — not this paragraph, which is a summary and will age.

The source code and schema are authoritative when they disagree with older prose or
recorded outputs. The active Ollama default in `config.py` and `.env.example` is
`gpt-oss:120b-cloud`. Documentation referring to Kimi is stale; README was reconciled to
this on 2026-08-15.

CI is `.github/workflows/ci.yml`: a backend job running pytest with
`CALLOSUM_RUN_INTEGRATION=1` against Postgres and Neo4j service containers (DSN vars are
`POSTGRES_DSN` / `NEO4J_*`, no `CALLOSUM_` prefix), `pip-audit` on the installed graph,
a migration-chain job (every migration up, down to base, and up again), and a frontend job
on **Node 22** running ESLint (since #290; ESLint resolves `typescript` to a TypeScript 6
alias because typescript-eslint does not support TS 7), Jest,
`npm audit --omit=dev --audit-level=critical`, and a Next build. A fourth job, `browser`, drives
the built app in Chrome against the API and both databases (`frontend/e2e/`; `model.py` there answers in place of a model, by fixed rules). CodeQL is `.github/workflows/codeql.yml`. The `llm`-marked tests stay
excluded through `addopts` in `pyproject.toml`, so their exclusion is not visible in the
workflow file. The mechanism gate is not in CI and remains a local run.

## Meridian product context

Callosum originated as the technical foundation for **Meridian**, an AI-first board
operating system for founder-led companies from pre-seed through Series B. The original
product discovery defined the real problem as workflow continuity—not merely scheduling
or storing board files. Founders typically assemble board work from Drive, email, Notion,
Slack, Zoom, and DocuSign. That stack fragments documents, decisions, approvals, and
follow-up; it forces repeated context reconstruction and makes strategic decisions hard
to retrieve, verify, or execute months later.

The intended Meridian product lifecycle is: plan a meeting → create/review an agenda and
board pack → publish a permissioned pre-read → run the meeting with grounded context →
review decisions and minutes → convert approved decisions into owned commitments → track
execution → retrieve history for the next meeting. Callosum provides the trustworthy
memory layer in that lifecycle: raw source retention, source-backed graph proposals,
human approval, hybrid graph/vector retrieval, and pre-retrieval RBAC. The `meridian/`
package adds the product domain on top: workspaces and membership, meetings, agenda,
board packs, minutes, decisions, resolutions, commitments, documents and an audit trail,
served by FastAPI and consumed by the Next.js app in `frontend/`. It sends an e-mail reminder or a task only after a
person confirms the exact words, and both are off until configured (`delivery`, P8). It does **not** yet
provide live meeting capture, calendar or e-signature connections, or cross-module integrations; those are later phases.

Product priorities from the original research are:

1. **Foundation / V1:** secure workspace, board preparation, agenda and pack review,
   live contextual assistance, decision/minutes review, and institutional memory.
2. **V2:** resolution policy, follow-up, and the bridge from approved decisions to
   measurable execution.
3. **V3:** cross-module context, natural-language knowledge search at scale, proactive
   risk signals, and evidence-backed recommendations.

The product must remain startup-first: simple, self-serve, integrated with mature
external tools, and focused on saving founder time while improving governance quality.
It must not claim to replace cap-table products, project-management products, or legal
governance systems. AI may draft, retrieve, summarize, and recommend; it may not silently
approve a fact, vote, resolution, owner, deadline, external message, signature, task, or
memory update. See `PRD.md` for the complete requirements and `ROADMAP.md` for the
authoritative sequential delivery gates and current progress status.

## Architecture

```text
source file (TXT/MD/VTT/PDF/DOCX)
  -> ingest.load -> content hash -> offset-preserving paragraph chunks -> embeddings
  -> Postgres: document + chunk rows                 -> Neo4j: matching (:Chunk) nodes
  -> LLM structured extraction -> evidence verifier
       -> verified entities/edges: Postgres proposed_change (pending)
       -> rejected edges: Postgres extraction_failure (quarantine)
  -> human approval -> Neo4j Entity / relationship + Postgres node_version

question + principal
  -> planner (canonical entity grounding) -> vector search AND bounded graph traversal
  -> each store enforces clearance before returning results
  -> merge graph facts and readable source chunks -> grounded LLM answer -> query_log
```

### Data ownership and bridge

| Concern | Postgres + pgvector | Neo4j |
|---|---|---|
| Source of truth | Raw documents, chunks, embeddings, permissions, approvals, versions, audits | No raw source text |
| Graph content | Pending mutations and provenance | `(:Entity)` nodes and approved relationship edges |
| Cross-store identity | Postgres creates the chunk UUID | `(:Chunk {id})` uses that same UUID |
| Provenance route | `document.raw_text` and chunk offsets | edge `chunk_id` -> `(:Chunk)` -> Postgres chunk |

Graph edges have `quote` and `chunk_id`. A graph result can therefore recover the exact
readable chunk; a vector result can follow `Chunk -[:MENTIONS]-> Entity` into the graph.

### Security and provenance invariants

1. **No LLM write path exists.** Extraction only inserts `proposed_change` records.
   `store.approve()` is the only normal graph mutation path. Do not bypass it for product
   behavior; `evaluate.seed_graph()` is the deliberately declared evaluation-only exception.
2. **No relationship without a verified contiguous quote.** `extract.verify()` requires
   non-empty evidence, distinct endpoints, emitted endpoints, and a `locate()` match in
   the source chunk. It tolerates only whitespace/case/typographic punctuation changes.
   Paraphrases and stitched quotes are failures, not approximations.
3. **Never discard a rejected extraction.** Every failed relationship must be recorded in
   `extraction_failure` with its reason and provenance stamp.
4. **Permission filtering is query-time and fail-closed.** SQL filters chunk sensitivity
   before ranking; Cypher requires every edge in a returned path to resolve to a readable
   source chunk. Do not move either filter after retrieval or make missing edge provenance
   readable.
5. **The chunk span must be exact.** For every `Chunk`,
   `raw_text[start_char:end_char] == chunk.text`. Quote spans are converted to absolute
   document offsets when proposals are queued.
6. **Embeddings are 1024 dimensions.** The schema's `VECTOR(1024)` and both providers
   depend on it. Switching embedding providers requires re-embedding the corpus even if
   dimensions match.
7. **Approved graph writes are replay-safe.** The graph is written first with `MERGE`, then
   the Postgres proposal is marked approved. Preserve that order because the stores have no
   distributed transaction.

## Repository map

### Root and runtime configuration

| Path | Responsibility |
|---|---|
| `README.md` | Product thesis, setup, commands, and stated limitations/status. Useful orientation; validate operational details against source/config. |
| `CONTRIBUTING.md` | Contribution policy. Declares the pipeline core frozen pending measured evaluation evidence; prioritizes frontend, corpus/eval data, traceability, and approval UX. |
| `AGENTS.md` | This implementation-oriented guidance for future agents and contributors. |
| `pyproject.toml` | Packaging, Python constraint (`>=3.12,<3.13`), dependencies, `callosum` console entry point, pytest marker/default selection, Hatch build configuration. |
| `.env.example` | Copy to `.env` for provider and database settings. Contains no secrets; `.env` is ignored. |
| `.gitignore` | Excludes local environment/build artifacts, `reference/`, generated graph outputs, and generated `eval/results.md`. |
| `docker-compose.yml` | Local Postgres 16 + pgvector on host `5433`, Neo4j 5 on `7474`/`7687`, and Keycloak 26 on `8080` for the P3 OIDC path; mounts the schema only on fresh Postgres volume initialization. All three bind to `127.0.0.1` only. Keycloak runs `start-dev` — in-memory H2, no TLS, nothing survives a restart. |
| `.github/workflows/ci.yml` | Backend job (pytest, gated suite, Postgres + Neo4j services), migration-chain job, browser job (Playwright), and frontend job (ESLint + Jest + audit + Next build). |

### Application package: `src/callosum/`

| Path | Responsibility |
|---|---|
| `__init__.py` | Package identity and version (`0.1.0`). |
| `config.py` | Pydantic settings loaded from `.env`, provider enum, endpoints/model defaults, chunk sizing, and the shared embedding dimension constant. `settings()` is cached. |
| `ontology.py` | Versioned Pydantic extraction contract: entity/relation/status/failure enums and `Entity`, `Relationship`, `Extraction` models. Bump `ONTOLOGY_VERSION` for semantic ontology changes and update the changelog. |
| `llm.py` | Provider boundary. Implements schema flattening/validation, structured generation, free-form answer synthesis, 1024-dimension embeddings, recoverable Ollama errors, and provider health checks. `text(on_text=)` hands over the reply as it is written, and inside `remembering(person)` the same prompt is answered from memory. No other module should call vendor SDKs directly. |
| `ingest.py` | Loads supported file formats, computes SHA-256 dedupe hashes, makes overlapping paragraph/sentence chunks with true character offsets, verifies/locates evidence quotes, and reads the date a document states at its head (`written_on`). Re-exports `llm.embed`. |
| `extract.py` | Holds the extraction prompt/version, invokes structured extraction, verifies every relation, stamps provenance, and offers Anthropic batch submit/collect. It proposes; it never writes to Neo4j. |
| `store.py` | Database integration. Owns Postgres transactions, document/chunk/proposal/failure queries, Neo4j constraints and bridge nodes, approved entity/edge writes, and idempotent approval sequencing. `pg()` keeps up to ten Postgres connections open and sets the workspace each time one is taken; `docs/performance.md` says what keeps two companies apart on one. |
| `retrieve.py` | Planner, canonical entity grounding, permission-filtered vector and graph search, graph-chunk resolution, context rendering, LLM answer synthesis, and query audit logging. It includes the graph-vs-vector ablation hook used only by evaluation. |
| `rank.py` | Orders what retrieval found: nearness, shared words, the approved facts a passage proves and, for a question about now, the newest document, joined by place. No model, and nothing is dropped. `retrieve.gather` then keeps the best ten and every passage behind a graph fact. |
| `evaluate.py` | Deterministic gold graph seed, JSONL gold-set loader, hybrid/vector-only evaluation, grounding/traversal metrics, append-only CSV recording, and Markdown results rendering. |
| `cli.py` | Typer interface for health checking, initialization, ingest, approval review/commit, query, Anthropic batch collection, gold seeding, evaluation, and failure reporting. |
| `graph.py` | Neo4j query gateway: the single place that opens Neo4j sessions. One method per query shape, every one scoped by `workspace_id`. New Neo4j operations go here, not in `store.py`. |
| `identity.py` | Resolves the caller and their per-workspace clearance from `membership` (not the legacy `principal.clearance`). |
| `conflicts.py` | Advisory post-ingest alias scan for entity conflicts. Writes nothing to Neo4j; resolution still goes through `store.approve()`. |

### Product package: `meridian/`

| Path | Responsibility |
|---|---|
| `meridian/*.py` | Domain modules, one per aggregate: `workspaces`, `tenancy`, `meetings`, `agenda`, `packs`, `prep`, `minutes`, `decisions`, `resolutions`, `commitments`, `board_members`, `documents`, `notes`, `attendance`, `audit`, `corrections`, `profiles`, `files`, `invitations`, `delivery`. Mutations record audit events via `audit.record_audit_event()` inside the caller's transaction; remaining coverage gaps are tracked in #166. In `notes`, a model only suggests: `approve_suggestion` is the sole path from meeting notes to a decision, commitment or stance; `correct_notes` files a new document and never edits the old one. `attendance` is who was at a meeting, said by a person and never by a model (`0037`). `decision`, `commitment` and `decision_stance` carry a `sensitivity` (`0034`); every read and write takes the caller's `clearance`, and it defaults to 0. `0040` adds what a decision record lacked, `decision_evidence` (words the server found in a document) and triggers that keep settled decisions, their positions and final minutes as they are. `corrections` keeps the old values, author and reason of every edit to a decision, commitment or attendance entry, in the transaction that makes it (`0035`, `0037`). `profiles` is what a company and a person say about themselves (`0038`): founders and admins change the company, everybody changes only themselves, and the runtime role may update those columns of `workspace` and `principal` and no others. `files` reads the words out of an uploaded file for a person to look over, and keeps nothing. `invitations` (`0039`, ADR-021) is the only way a person is created at runtime, by a database function: the link works once, for the verified email it was made for. `delivery` (`0041`) is the only thing that sends: a person sees the exact words and confirms them, no connection is held during the network call, a task repeats under one key, and an e-mail that may have left is never repeated without a person. Both channels are off until configured. `0044` keeps a position by board member, and by name only for somebody who is not on the board. `documents.raise_level` (`0045`) closes a document to more people, in both stores, and the database refuses to lower a level. `0042` takes DELETE from the runtime role everywhere but on agenda items, meeting material and items of a draft pack. |
| `meridian/facts.py` | The product path to `store.approve()`: lists what extraction proposed, clearance-filtered with a withheld count, and approves or rejects one fact, or approves the several a person ticked: each in its own transaction, with its own audit event, and never picked for them. Says when a name also has another type, because the engine writes a statement to every thing of that name. |
| `meridian/api/` | FastAPI app (`main.py`) with one router per domain plus `auth`/`session` (OIDC + demo sessions), `ask` (`POST /api/ask` over `retrieve.ask`), `limits` and `errors`. `later` gives reading a document by the model its own threads, so that many at once do not stop the API. `workspace_id` and clearance come from the session, never the client. |
| `meridian/migrations/` | Alembic chain (`alembic upgrade head`). Derive the head with `ls meridian/migrations/versions/`; files are checksummed in `CHECKSUMS.json` and immutable once merged. |

### Frontend Application: `frontend/`

| Path | Responsibility |
|---|---|
| `src/app/` | Next.js App Router providing the Meridian shell (Sidebar, Header, Layout) and feature pages (e.g., `entity-conflicts`). |
| `src/app/globals.css` | The semantic token layer of "the pen and the highlighter" (2026-12-26): light-first with a dark theme (`data-theme`, toggled in `components/theme.tsx`), ink blue = what a person does, violet reserved for Institutional Memory and the highlighter over proved words, a deep blue cover round the page. `palettes.css` holds the four other colour combinations a reader can choose. Tailwind's `dark:` variant is deliberately bound to a `.dark` class that is never applied, so vendored `dark:` classes can never fire (the dark theme comes only from the tokens) — do not remove that binding. See `frontend/DESIGN.md`. |
| `src/components/` | Reusable UI components. `ui/passage.tsx` (a quote, highlighted only when its words were found in the source) and `ui/entry.tsx` (a record with a margin) carry the design; `section-tabs.tsx` draws the tabs of a place (`lib/pages.ts` lists the seven places and their pages); `memo.tsx` is the mascot, flat and in 3-D; `ui/monogram.tsx` is a person's initials; `ui/document-link.tsx` opens a source at `/documents/[id]`, which marks its approved quotes where they stand in its text, for a reader cleared for all of it (ADR-020); `lucide-react` for icons. `AssistantRail.tsx` and `assistant/` are the panel on the right: it reads plain requests with `lib/commands.ts` (no AI), opens the pages' own forms, and sends everything else to `POST /api/ask`, whose answer it shows while it is written. It never writes without a click. |
| `src/lib/` | The typed API client layer. Ten modules call the real API through `lib/http.ts`, which shares an answer on its way, or up to 0.3 s old, and forgets it on every write (agenda, board members, commitments, decisions, documents, meetings, minutes, packs, people, resolutions). `graph` reads `GET /api/graph` and `assistant` reads `POST /api/ask` (#100). `insights` derives the dashboard's memory tiles from the live graph; only its quality panel is sample data, and it is labelled. |

### Persistence: `schema/`

| Path | Responsibility |
|---|---|
| `schema/postgres.sql` | Initial Postgres schema. Defines clearance ladder, principals/ACL grants, source documents, vector chunks, append-only versions, pending proposals, extraction quarantine, and query logs. Also creates pgvector/HNSW indexes. Compose only runs it on a fresh volume; product schema changes are Alembic migrations in `meridian/migrations/`, not edits here. |

Key tables:

- `sensitivity`, `principal`, `acl_grant`: access-control model; current retrieval uses the numeric clearance ladder.
- `document`, `chunk`: durable source and embeddings. `chunk.sensitivity` is intentionally denormalized for the hot permission predicate.
- `proposed_change`, `extraction_failure`: reviewable extraction outcome and experimental data.
- `node_version`: append-only approval history snapshot.
- `query_log`: audit trail and source of future analysis.

### Documentation: `docs/`

| Path | Responsibility |
|---|---|
| `docs/architecture.md` | Mermaid system/retrieval/memory-update diagrams and design rationale. |
| `docs/architecture.png` | Rendered architecture image displayed by the README. |
| `docs/findings.md` | Research/evaluation log and the rationale for the freeze boundary, grounding stage, RBAC gate, and corpus-growth roadmap. Read before proposing core changes. |
| `docs/ontology-changelog.md` | Version history for ontology semantics. Current source declares version 2, adding `REQUESTED`. |

### Datasets and evaluation: `data/` and `eval/`

| Path | Responsibility |
|---|---|
| `data/demo/board_meeting_12_transcript.txt` | Pricing-rejection and stance/polarity demo corpus. |
| `data/demo/board_meeting_13_transcript.txt` | Later pricing reversal corpus; exercises `SUPERSEDES`, temporal reasoning, and `REQUESTED`. |
| `data/demo/compensation_review_CONFIDENTIAL.txt` | Sensitivity-3 corpus used to prove both vector and graph RBAC behavior. |
| `eval/notes/` | Made-up meetings and `gold.json`, the known answers for `scripts/eval_notes.py`, which scores what the model suggests from meeting notes (P6-D). Each run is its own file in `runs/`; never edit one. |
| `eval/gold.jsonl` | Versioned JSONL questions with expected/forbidden answer fragments, graph facts, canonical entity targets, and negative-grounding cases. Strata: lookup, relational, multi-hop, temporal, grounding adversarial/negative, and RBAC. |
| `eval/golden/` | A second made-up company (51 documents, 295 facts) with 120 open and 80 hidden questions, each with the sentence that proves its answer. `scripts/eval_golden.py` checks it and measures search without a model. **Whoever changes search never opens `hidden.jsonl`.** |
| `eval/support/` | Sentences marked by hand, to test `scripts/eval_support.py`: is each sentence of an answer backed by the source it cites? |
| `eval/results.csv` | Append-only historical per-question run log. Do not overwrite it; each evaluation appends rows. |

### Automation and tests

| Path | Responsibility |
|---|---|
| `scripts/demo.sh` | Destructive local demo: resets Docker volumes, performs ordinary model extraction, reviews failures, approves all, and asks two queries. |
| `scripts/latency.py` | How long each API read takes, next to the least it could take. Reads only. |
| `scripts/eval.sh` | Destructive reproducible evaluation: resets volumes, ingests without extraction, seeds the declared gold graph, then runs the benchmark. |
| `tests/test_pipeline.py` | Fast deterministic coverage of chunk/quote offsets, graph-chain rendering, gold graph/question consistency, verification/quarantine behavior, and evaluator scoring. |
| `tests/test_extraction.py` | Live-provider LLM regression tests for polarity, recall floor, supersession, boilerplate restraint, and quarantine. Marked `llm`, excluded from normal pytest runs. |
| `tests/test_*_api.py`, `test_*_audit*.py`, `test_*_write_api.py` | Product API, audit-coverage and write-path tests. Most need `CALLOSUM_RUN_INTEGRATION=1` and the Compose stack. |
| `tests/test_no_raw_cypher.py`, `test_openapi_input_guard.py`, `test_migration_immutability.py`, `test_readme_pin.py` | Structural guards: no new raw Cypher, no client-supplied tenancy, merged migrations unchanged, README figures match their pinned SHA. |
| `frontend/__tests__/` | Jest suites, including the design guards `tailwind-var-syntax`, `palette-contrast` and `motion-contract`. |

## Operational workflows

### Local setup and safe checks

```bash
docker compose up -d
uv venv --python 3.12
uv pip install -e .
cp .env.example .env
ollama signin
ollama pull bge-m3
callosum doctor
callosum init
pytest -q
```

On Windows, invoke the shell scripts through a Bash-capable environment. Both scripts
run `docker compose down -v`; they delete local database volumes. Never run them against
anything whose local data must be kept.

### Normal ingestion and review

```bash
callosum ingest-doc path/to/file.txt --type transcript --sensitivity 1
callosum pending
callosum failures
callosum approve <id>          # preferred review path
# `callosum approve --all` is a demo shortcut, not a production review workflow
callosum query "Why did we reject Pricing Model B?" --as "Raj Malhotra"
callosum reembed               # once after migration 0036, while people work: puts old documents in the word index
```

Supported inputs are PDF, DOCX, TXT, Markdown, and VTT. Ingestion is idempotent by
content hash: an identical document is deliberately skipped. `--batch` is Anthropic-only;
`--no-extract` stores chunks/embeddings but leaves the graph for `seed-eval`.

### Evaluation protocol

Use `bash scripts/eval.sh` for the comparable baseline. It performs a deterministic
retrieval experiment, not an extraction-quality experiment:

1. Ingest documents with `--no-extract`.
2. Seed `evaluate.GOLD_GROUPS` into Neo4j as a declared gold graph.
3. For every JSONL item, calculate one temperature-0 plan and reuse it for hybrid and
   vector-only arms.
4. Score answer fragments/forbidden fragments, graph-fact recall, grounding correctness,
   false-positive grounding, and no-grounding traversal recall.

`eval/results.md` is generated and ignored; `eval/results.csv` is the persistent log.
Do not claim an improvement from a single answer anecdote. Report the relevant stratum,
the graph-fact mechanism measure, provider/model, corpus, and baseline comparison.

## Change rules

### Do

- Add corpus documents and paired gold questions across strata; maintain a clear
  source-to-gold trace and extend the capability matrix rather than adding duplicate data.
- Write deterministic tests for all changes to parsing, offsets, schema, evaluation logic,
  or access control. Run `pytest -q`; deliberately run `pytest -m llm` only with a
  configured live provider and when the cost/nondeterminism is acceptable.
- **When you add or remove test cases, update the counts in `README.md` in the same PR.**
  The "What is built" table and the two verification commands both quote a test count, and
  a count that drifts is worse than no count: a reader cannot tell a stale figure from a
  regression, and the repository has already paid for that once — `phase.md` advertised
  "612 backend passed (0 failed)" for four days while the gated suite was failing 26 tests
  (#123, #127). State the commit the figure was measured on, and say whether it came from a
  run or from `pytest --collect-only`. The same applies to the API operation/path/router
  counts and the migration head when you add an endpoint or a migration.
- Keep provider access behind `llm.py`, typed extraction behind `ontology.py`, and Postgres
  storage operations behind `store.py`. **A new Neo4j operation goes through the gateway
  `graph.py`, not `store.py`** (owner's decision 2026-08-13, `rules.md` §3): `store.py` is
  frozen and `graph.py` is not, so routing a new product write through `store.py` turns a
  product feature into a frozen-core edit and gains nothing. The `FROZEN_ALLOWLIST` in
  `tests/test_no_raw_cypher.py` grandfathers pre-existing sites pending migration — it only
  shrinks, and new work does not join it.
- Stamp extraction proposals and failures with provider, model, prompt, and ontology
  versions. Bump the relevant version when changing prompt or ontology semantics.
- Preserve compatibility between `RelationType`, the extractor prompt, gold seed data,
  evaluation expectations, and Neo4j relationship validation.
- Treat permission tests as security tests; validate both vector and graph sides whenever
  RBAC, chunk provenance, Cypher, or retrieval merge behavior changes.
- Add any web/frontend code as an isolated package/layer over existing functions; do not
  make it part of the frozen core unless measurement justifies it.

### Do not

- Do not modify `ingest.py`, `extract.py`, `retrieve.py`, `store.py`, or
  `schema/postgres.sql` merely to make code look cleaner. The documented freeze boundary
  requires a measured shortcoming and an evaluation result.
- Do not permit model output to write Neo4j directly, auto-approve changes, or silently
  drop unverified relationships.
- Do not weaken `locate()` into fuzzy semantic matching. Its narrow tolerance protects
  provenance; paraphrases are failures.
- Do not remove the SQL/Cypher clearance predicates, filter after ranking/traversal, or
  return a path with an edge missing `chunk_id`. A confidential quote on an otherwise
  benign relation is still confidential.
- Do not interpolate unsanitized values into Cypher. Relationship type interpolation is
  safe only because `store.apply_relationship()` validates it against `RelationType`;
  `max_hops` is likewise constrained to 1–3.
- Do not mutate, truncate, or replace historical `eval/results.csv`, quarantine rows, or
  version history to make results look better.
- Do not use `approve --all` as the assumed workflow for sensitive documents.
- Do not use a different embedding dimension without a schema migration and full
  re-embedding.

## Known technical limits and active research risks

- Entity resolution is exact `(name, type)` matching; aliases and same-name people can
  collapse or split incorrectly.
- Planner grounding currently passes all graph names to the LLM. This is suitable for the
  small demo graph, not a large vocabulary; future candidate retrieval must be evaluated.
- The grounder has a documented precision failure: it may force a pricing-adjacent term to
  `Pricing Model B` instead of abstaining. `grounding_neg` measures this explicitly.
- The corpus is still synthetic/small. Board Meeting 12 tests polarity; Meeting 13 tests
  temporal reversal. The findings document identifies aliasing, conflicting evidence, and
  contextual references as future corpus capabilities.
- A foundational Next.js frontend exists, but full workspace data integration, real-time transcription, role inheritance and robust entity resolution do not yet exist. (Alembic migrations do exist, under `meridian/migrations/`.)
- `acl_grant` exists in the schema as an escape hatch, but the current retrieval predicates
  use clearance only. Do not state that per-object ACL grants are enforced until the query
  paths actually incorporate them.
- Generated documentation has historical naming/date inconsistencies. Record the exact
  commit, model, configuration, and date for any new findings instead of silently editing
  history.

## Before handing off a change

1. Check `git diff` and confirm only intended files changed.
2. Run the fast test suite; include the command/result in the handoff.
3. If the test count changed, update `README.md` to match before opening the PR — see the
   rule in "Change rules → Do". The numbers to keep honest are:

   | Figure | Where it lives | How to get it |
   |---|---|---|
   | Backend tests | README "What is built" + verification block | `CALLOSUM_RUN_INTEGRATION=1 pytest` (or `--collect-only` if the stack is down — say which) |
   | Frontend tests / suites | same two places | `cd frontend && npx jest` |
   | API operations / paths / routers | README "What is built" | count from `app.openapi()`, not by grepping decorators |
   | Migration head + count | README "What is built" | `ls meridian/migrations/versions/` |
4. For a schema/config/provider change, verify `callosum doctor` against a fresh local
   environment when practical.
5. For core retrieval/extraction changes, run the documented eval baseline and compare the
   appropriate stratum and mechanism metrics with the prior CSV rows.
6. For RBAC changes, prove both that a high-clearance principal receives authorized source
   text and that a low-clearance principal cannot receive it through vectors, graph facts,
   graph quotes, or graph-resolved chunks.
