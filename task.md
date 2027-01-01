# task.md: make Meridian faster, with proof

Started 2027-01-01 on `b94e986`, at Devguru's request. Agents take the tasks from top to bottom, one at a
time: two agents measuring at once would spoil each other's times. An agent does its task, writes the
result here, and stops. The next one starts from this file.

## Rules for every task

1. **Flame graph first** (`scripts/flame.py`), then the change, then the same graph and the same timing again.
   No change without a number before it and a number after it, from the same machine within the same hour.
2. **Say how near it is to the least possible.** Work out the floor (for a read: the web framework plus the
   fewest trips to the database that still do the work) and measure it. "Cannot be faster" may be written only
   next to what the remaining time is, and why each part has to stay.
3. A change that gains less than the noise is taken out again and listed under "Tried, and not kept".
4. **Nothing that protects data gets weaker:** row-level security, the workspace set on every connection
   before use, clearance filters inside the queries, membership checked on every request (ADR-012), audit
   events, verified quotes. No cache may show somebody what they may no longer read.
5. Same results as before, unless a task says otherwise. Add one test where a mistake would be silent.
6. No new packages. No migration without a measured need; merged migrations are never edited.
7. Found something else? Add a row under "Found on the way", with its evidence. Do not fix it in passing.

## Starting point (2027-01-01, `b94e986`, 51 documents, 112 passages, 295 facts)

Middle of 30 reads (15 for the dashboard) and of 5 page loads, on Devguru's Windows laptop.

| What | Time | What the flame graph shows |
|---|---:|---|
| `/health` | 3.8 ms | the web framework alone |
| A list (`/api/meetings`, decisions, documents...) | 20 to 24 ms | 95% is waiting for Postgres; 45% is `store.pg` taking and returning a connection |
| `/api/graph` | 97 ms, slowest 987 | 56% is the two Neo4j queries, 16% reading the sources from Postgres |
| The dashboard's 8 reads at once | 131 ms | |
| A question, without the AI's own writing | — | `vector_search` 60%, `candidate_entities` 47%, turning a vector into text 18% |
| Starting the API | about 6 s | 51% `documents.py` and what it loads, 13% reading security certificates |
| Memory page, until it stops changing | 1,381 ms | 934 ms of script; about 60% arranges the dots of the map |
| The other seven pages | 557 to 716 ms | 148 to 224 ms of script; 55 to 86 requests |

## Tasks

| # | Task | Status | Result |
|---|---|---|---|
| T1 | Fewer trips to Postgres for one request (`store.pg`, `deps.py`, `identity.py`) | open | |
| T2 | `/api/graph`: the two Neo4j queries, the sources, and the slowest case | open | |
| T3 | A question: `candidate_entities`, `vector_search`, the vector sent as text | open | |
| T4 | Memory page: arranging the dots must not hold up the browser | open | |
| T5 | Other pages: script size, number of requests, repeated drawing | open | |
| T6 | A big company: 5,000 passages, 300 meetings, 1,000 decisions; what grows, and why | open | |
| T7 | Starting the API, and the memory it uses | open | |
| T8 | Audit of all changes: bugs, leaks between companies, lost tests | open | |

## Found on the way

| From | What | Evidence | Status |
|---|---|---|---|

## Tried, and not kept

| Task | What | Why not |
|---|---|---|

## Handover notes

