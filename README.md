<div align="center">

# Meridian, built on Callosum

**The board workspace that shows its evidence.**

Plan the meeting, build the pack, record the decision, and find out a year later
why it was made, with the sentence that proves it.

[![CI](https://github.com/Cloverag/callosum/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Cloverag/callosum/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Cloverag/callosum/actions/workflows/codeql.yml/badge.svg?branch=master)](https://github.com/Cloverag/callosum/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2563EB)](LICENSE)
![Python 3.12](https://img.shields.io/badge/python-3.12-2563EB)
![Next.js 16](https://img.shields.io/badge/next.js-16-2563EB)

[Watch the demo](#see-it-work) · [Quick start](#quick-start) · [How it works](#how-it-works) · [What was measured](#what-was-measured) · [Limitations](#limitations)

<img src="docs/media/meridian.gif" width="830" alt="The Meridian app: the same board pack opened by a founder, who sees three documents, and by an investor, who sees two and a notice that one was withheld. Then an overdue commitment is added to the agenda, a pack is published, and a relationship in the memory graph shows its source quote.">

[Full-quality video (MP4)](docs/media/meridian-demo.mp4)

</div>

## What it is

Startup board work is spread over Drive, email, Slack and Notion. Six months later nobody
can say why a decision was made, or who objected.

This repository holds two things that solve that together:

- **Meridian** is the product: meetings, agendas, board packs, minutes, decisions,
  resolutions and commitments in one workspace, with access rules checked on the server.
- **Callosum** is the memory engine underneath. It reads source documents and proposes
  facts. Each proposed relationship must carry a quote that a string search found in the
  source, and a person must approve it before it is stored.

> **"Why did we reject Pricing Model B?"**
>
> Who proposed it, who supported it, who opposed it, in which meeting, and what came out
> of it. Each with the sentence that proves it.

The name comes from the *corpus callosum*, the fibres that join the two halves of the
brain. Here the halves are a knowledge graph and a vector store.

## See it work

Every clip is a recording of the real app at `7c0e36e`, filled with made-up data about a
fictional company. Nothing is a mock-up. Waiting time is cut. **The app has been redesigned
since** ([#339](https://github.com/Cloverag/callosum/pull/339)): it does the same things and looks different, and the clips and screenshots
have not been recorded again yet.

### The same pack, two people

<img src="docs/media/access.gif" width="830" alt="Two recordings side by side. The founder's pack lists three documents. The investor's lists two and says one document is above their clearance.">

The investor learns that one document is missing, and never learns its title. The query
leaves it out on the server, so there is nothing hidden in the page to find.

### Prepare from what the board left unfinished

<img src="docs/media/prepare.gif" width="830" alt="The Prepare meeting page lists overdue commitments. One is added to the agenda with a click.">

Overdue commitments and open decisions become suggested agenda items. Each one links to
its source, and nothing joins the agenda until someone adds it.

### Build and publish a board pack

<img src="docs/media/pack.gif" width="830" alt="A new pack is created for a meeting, three documents are added, and version 1 is published.">

Meridian checks the pack for stale or missing material first. A published version is
frozen: to change it you issue the next version, and the old one stays on record.

### Follow a decision back to its quote

<img src="docs/media/memory.gif" width="830" alt="Zooming into the memory graph. The line from Marcus Webb to Reject Pricing Model B says OPPOSED, and shows the quote and the source document.">

Point at any line in the graph to read the sentence it came from. This clip was recorded when
the page still showed sample data. It now shows your workspace's approved facts, filtered to
what you may read.

<details>
<summary><b>More screens</b>: dashboard, decisions, resolutions, documents</summary>

| | |
|---|---|
| ![Dashboard with the next board meeting and open actions](docs/screenshots/dashboard.png) | ![Decisions, showing who supported and who opposed, in their own words](docs/screenshots/decisions.png) |
| ![An adopted resolution with each director's vote](docs/screenshots/resolutions.png) | ![Documents with their access level and version history](docs/screenshots/documents.png) |

</details>

### Try it yourself

The public demo is at
**[callosum-demo.vercel.app/demo](https://callosum-demo.vercel.app/demo)**. No sign-up:
pick a fictional person and compare what they can open.

| You are | Clearance | Documents in the pack | Withheld |
|---|---|---|---|
| Raj Malhotra, founder | 4 | 3 | 0 |
| Priya Nair, exec | 3 | 3 | 0 |
| Marcus Webb, investor | 1 | **2** | **1** |

Its API runs on one 2008 home computer, so **it is sometimes offline**. If the page cannot
load a pack, use the clips above or the [quick start](#quick-start). The person picker is
safe only because that server holds nothing but invented minutes; see the
[demo sign-in spec](docs/deploy/DEMO_AUTH_SPEC.md) and the [privacy notice](docs/privacy.md).

### Ask, or have a form opened for you

A panel beside every page takes plain requests. "Add a decision: hire a CFO" opens the app's own
form, filled in. "Who opposed a decision?" is answered from the record, with the sentences that
prove it. A question goes to the model, which answers with numbered sources. When the model is
down, the panel says so and searches the approved record itself. **Nothing is written until a person
saves the form.**

## How it works

![Architecture](docs/architecture.png)

```
documents ──► ingest ──► chunks ─┬─► pgvector embeddings   (Postgres)
                                 │
                                 └─► extract ──► verify() ──► proposed_change
                                                    │              │
                                              quarantine      human approval
                                                                   │
                                                                   ▼
                                                    entities + edges (Neo4j)
```

A chunk has the same UUID in Postgres and in Neo4j. A vector hit can therefore walk into
the graph, and a graph hit can fetch the passage that proves it.

**Stack:** Postgres 16 with pgvector, Neo4j 5.26, Python 3.12 with FastAPI, Next.js 16.5.1
with React 19 and Tailwind v4, Keycloak 26 for sign-in. The model provider is swappable and
defaults to Ollama (`gpt-oss:120b-cloud` to extract, `bge-m3` to embed).

### Compared with ordinary RAG

| | Typical RAG | Callosum |
|---|---|---|
| Stored | chunks + embeddings | chunks + embeddings **+ a verified edge graph** |
| Source of truth | the model's output | the located quote |
| Fabrication | mitigated by prompting | **refused at write time** |
| Multi-hop | hope the chunks co-occur | explicit 2-hop traversal from a grounded seed |
| Access control | filtered after retrieval, or not at all | excluded **before** retrieval, in SQL and Cypher |
| AI autonomy | writes freely | **none for writes**: a person approves every change |

### The rule that everything rests on

> No relationship enters the graph without a verbatim quote that `locate()` found in the
> source document.

The model may still invent things. An invention cannot become memory, because the check is
a string search and not a judgement. `locate()` allows for differences in spacing, letter
case and typographic punctuation, and nothing else. **A paraphrase counts as a
fabrication.**

A rejected relationship is kept in quarantine with a typed reason, so you can see how often
a model makes quotes up, and on which kinds of fact.

## What was measured

The graph has to earn its place next to a vector store. This test keeps the documents, the
questions and the traversal code the same, and changes only whether the planner may link a
question to a known entity:

| Setup | Graph facts recalled, on questions that need the graph |
|---|---|
| Exact name match only | **38%** |
| Planner grounding on | **100%** |

The same run shows where retrieval goes wrong:

| Stage | Result |
|---|---|
| Candidate recall — right entity offered | **100%** (21/21) |
| Entity grounding — correct seed chosen | **81%** (17/21) |
| Traversal — given correct grounding | **100%** |
| Grounding precision — abstain when there is no referent | **50%** (1/2) |

The loss is in choosing the entity. Traversal did not fail once it had the right start.

> **Provenance.** One model, one synthetic corpus and a **30-item** gold set, last run on
> **2026-07-20** and recorded in `eval/results-v2.csv`. Across the last four recorded runs the first table ranged from 38 to 43%
> without grounding and 95 to 100% with it. `eval/gold.jsonl` has since grown to 52
> questions, and the engine changed in #317 and #319. Neither has been measured with a
> full run (#203).

See the [raw rows](eval/results-v2.csv), and [the research log](docs/findings.md) for the
method and the experiments that failed.

## Where the project is

| Track | State |
|---|---|
| **Memory engine** (`src/callosum/`) | **14 / 14 checkpoints accepted**, frozen at `eval-baseline-v3` |
| **Product** (`meridian/`, `frontend/`) | **6 / 13 phases accepted**: P0 to P5. Latest: [P3](docs/reviews/2026-12-23-p3-gate-packet.md) and [P5](docs/reviews/2026-12-22-p5-gate-packet.md) |

P3 (sign-in, tenancy and accessibility) and P5 (meetings, agendas and packs) were accepted on
2026-12-23. **P6** (meeting notes, suggestions and corrections) is built and not yet accepted: the
quality of its suggestions does not meet the bar we set yet (two of three runs suggested a skipped item as a decision).
**P7** (the whole record of a decision, and minutes drafted from it) and **P8** (work for every passed decision, and
reminders and tasks that a person confirms before they leave) are built and merged, and not yet accepted: that takes a maintainer
who did not build them. Both ways of sending are off until somebody sets them up.

What was found while building them, by five deep audits and by four AI testers using the app in a browser, is listed with
what was done about it in the [roadmap](ROADMAP.md) (P8.5). No real founder or director has tried it yet. Accessibility is checked by automated
tests, not by a person. Live meeting capture and e-signature are later phases.

<details open>
<summary><b>Size and test results, pinned to one commit</b></summary>

| | |
|---|---|
| Backend tests | **1984** passing, gated suite (0 failed, 5 llm-deselected) |
| Frontend tests | **1068** passing, 84 suites |
| Browser test | **26** passing, the built app against real databases, with a stand-in for the model |
| API | **131 operations** across 109 paths, 18 tags (health is untagged) |
| Migrations | 45, head `0045_raise_document_level`, forward and reverse tested |
| Architecture decisions | 21 ADRs |
| Commits | 1007 (`git rev-list --count ff1ea9f`) |

Measured on `ff1ea9f` (master, 2027-01-02, after P7, P8 and P8.5 landed). The test figures are a **real run**: CI run
[53298145451](https://github.com/Cloverag/callosum/actions/runs/53298145451), the gated
backend tier against Postgres 16 and Neo4j service containers (1984 passed, 5
llm-deselected, 0 failed), and Jest (1068 tests, 84 suites) with a clean Next 16.5.1 build.
Since #290 the frontend job also runs ESLint. The API figure is counted from
`app.openapi()`, which reports tags; migrations from `meridian/migrations/versions/`.
Commits, migrations and ADRs derive at `ff1ea9f`, and `tests/test_readme_pin.py` checks
them against that pin. The ungated collection count was not
re-measured at this pin and is not quoted. The evaluation was not re-run after the engine
changes in #317 and #319; targeted tests cover them.

</details>

## Engineering worth a look

**A gate with no model in it.** The security part of the evaluation is deterministic, so it
runs even when no model provider is up. It appends to `eval/mechanism.csv`, and the rows
must come back byte-identical. When the definition of "verified" was tightened inside the
frozen core, the rows did not change, which showed that no retrieval result had moved.

**A schema test in place of a review habit.** No endpoint accepts `workspace_id` or
`clearance` from a client. A test walks the generated OpenAPI schema and fails the build if
either name appears anywhere, including inside a request body or as a header. A reviewer
would miss it, because an endpoint with a `workspace_id` filter looks ordinary.

**Withholding is announced, never silent.** A reader with lower clearance is told how many
documents a board pack withheld, and never which ones. A pack that looked complete when it
was not would mislead the board. [ADR-018](docs/ARCHITECTURE_DECISIONS.md) records the
decision.

**Tenant isolation in the constraints.** Postgres checks foreign keys as the table *owner*,
which skips row-level security. A single-column reference can therefore link two tenants
that cannot read each other. The team reproduced that as an attack, then closed it with
composite `(id, workspace_id)` keys that reject it even on a superuser connection. The keys
cover 16 relationships across 14 tables (`0019_composite_tenant_fks`, #41). That migration
also changed some delete rules by accident, and `0021_fix_composite_fk_cascades` restored
them (#122, #127).

The [Technical Overview](docs/TECHNICAL_OVERVIEW.md) has the full write-up: architecture,
evaluation method, security model and future work.

## Quick start

You need Docker, Python 3.12, [uv](https://docs.astral.sh/uv/), Node 22 and
[Ollama](https://ollama.com). On Windows, activate with `.venv\Scripts\activate`.

**1. Start the databases and install**

```bash
docker compose up -d                     # Postgres, Neo4j, Keycloak
uv venv --python 3.12 && uv pip install -e ".[dev]"
source .venv/bin/activate
cp .env.example .env
ollama signin && ollama pull bge-m3      # cloud model + local embeddings

alembic upgrade head
callosum init
callosum doctor                          # checks the provider and both stores
```

**2. Ask the engine something**

```bash
callosum ingest-doc data/demo/board_meeting_12_transcript.txt --type transcript --sensitivity 1
callosum ingest-doc data/demo/compensation_review_CONFIDENTIAL.txt --type memo --sensitivity 3

callosum pending                         # proposed facts, lowest confidence first
callosum failures                        # rejected ones, each with its reason
callosum approve --all                   # demo shortcut; review one by one in real use

callosum query "Why did we reject Pricing Model B?" --as "Raj Malhotra"
callosum query "What is Priya's compensation?" --as "Marcus Webb"   # withheld
```

**3. Open the web app**

It needs two processes. Load the demo board and sign-ins first by following
[docs/demo-setup.md](docs/demo-setup.md).

```bash
uvicorn meridian.api.main:app --reload --port 8000        # terminal 1, repository root, venv active
cd frontend && npm install && npm run dev                 # terminal 2, http://localhost:3000
```

If pages load but every panel shows an error, the API is not running. Check it with
`curl -s localhost:8000/health/engine`, and set `MERIDIAN_API_ORIGIN` if it is not on
port 8000.

<details>
<summary><b>Calling the API from your own code</b></summary>

- **Writes that carry the session cookie need an `X-Requested-With` header** (any value).
  It is the CSRF check: `SameSite=Lax` alone treats other localhost ports and sibling
  subdomains as same-site. A cookie-carrying `POST`/`PATCH`/`PUT`/`DELETE` without it is
  refused with 403.
- **Document intake answers once the text is stored, before extraction finishes.** The
  model reads it in the background, so proposals and quarantine rows show up shortly
  after the `201`, not in it. `raw_text` is capped at 1,000,000 characters.
- **pgvector is pinned to `0.8.0`** (`docker-compose.yml` and CI), because vector search
  depends on its iterative index scan to fill `k` after the clearance filter. An existing
  local volume keeps whatever image created it, so run `docker compose pull` and recreate it.

</details>

### Run the checks

```bash
callosum eval-mechanism                                   # deterministic gate, no LLM
CALLOSUM_RUN_INTEGRATION=1 python -m pytest               # 1984 tests, real stores
cd frontend && npx jest && npm run build                  # 1068 tests, 84 suites
```

The second line needs the containers running. Without `CALLOSUM_RUN_INTEGRATION=1`, only
the tests that need no database run.

## Limitations

- **The corpus is entirely synthetic.** 19 authored documents about a fictional company.
  No real organisational documents have ever been ingested, and this is the largest threat
  to the results. There is direct evidence it matters: a quote-location defect that would
  have silently dropped edges from every Windows-sourced document survived 461 tests and a
  green evaluation gate, because no file in the corpus used CRLF line endings.
- **Accessibility is designed, not audited.** Built to WCAG 2.2 AA as a hard floor; the
  verification checkpoint was deferred.
- **The linker does not reliably refuse.** Asked about something the graph has never heard
  of, it declined one time out of two in the 2026-07-20 run. The set now holds seven such
  questions, and this has not been measured again. It is the weakest number here.
- **The mechanism gate is not in CI.** CI runs the gated backend suite against real Postgres
  and Neo4j, the migration chain both ways, `pip-audit`, ESLint, Jest, `npm audit` and a
  production build. The mechanism gate and the full evaluation are still run by hand.
- **Observed-tier numbers are a single run of a single model.** Multi-run stability has not
  been characterised.
- **Open items from the #249 audit.** These are not fixed yet, and the reasons are given here:
  - **A name shared by two entity types gets the edge twice.** `apply_relationship` matches endpoints by
    name alone. The review page now asks which one it is, and turns the other down. If a person
    approves both, both still get the edge.
  - **The first evaluation was not run again after search changed.** `scripts/eval.sh` has to be run and
    compared before the table under "What was measured" says anything about today's search. What changed was
    measured on a second made-up company instead: see [the research log](docs/findings.md).
  - **A stance names a board member, not who typed it.** Since `0044` it belongs to the board seat,
    so a renamed member keeps one. Who recorded it is in the audit trail only. Somebody who is not
    on the board is still kept by name.

## Repository map

| Path | |
|---|---|
| `src/callosum/` | the memory engine, **frozen** at `eval-baseline-v3` |
| `meridian/` | the product: domain modules, FastAPI, Alembic migrations |
| `frontend/` | Next.js application, 22 pages including `/demo` and `/privacy` |
| `eval/` | gold questions, results, the deterministic gate log |
| `docs/TECHNICAL_OVERVIEW.md` | the full engineering write-up |
| `docs/findings.md` | the research log, with every experiment including the failures |
| `docs/ARCHITECTURE_DECISIONS.md` | 21 decision records, 001 to 021 |
| `docs/compliance/` | control matrix, processors, incident one-pager, GitHub settings checklist |
| `docs/privacy.md` | public demo privacy notice (also `/privacy`) |
| `ROADMAP.md` | phase gates and what is deliberately deferred |
| `CONTRIBUTING.md` | the frozen-file list and the rule protecting it |
| `SECURITY.md` | how to report a vulnerability |
| `LICENSE` | MIT |

## Provenance

The product requirements come from an assignment by
[@Devguru-codes](https://github.com/Devguru-codes/meridian_pre_intern_work): a PRD, use
cases and a static HTML mock-up. This repository is the working system that document
describes, plus the memory engine underneath it. Devguru now co-maintains it with
[@Cloverag](https://github.com/Cloverag).

Licensed under the MIT License. See `LICENSE`.
