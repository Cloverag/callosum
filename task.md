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
| T1 | Fewer trips to Postgres for one request (`store.pg`, `deps.py`, `identity.py`) | done, reviewed | Trips per request with a signed-in session: a list 8 -> 2, `/auth/context` 9 -> 2; decisions, commitments, packs, resolutions 9 -> 6. One process each, old and new in turns, 200 requests, two runs, middle: meetings 16.0/15.9 -> 10.4/10.1 ms, auth/context 16.8/16.5 -> 10.1/9.6, documents 18.2/18.1 -> 12.5/12.1, decisions 18.3/17.8 -> 15.6/14.9, /health 4.4/4.2 -> 4.3/4.1 (unchanged). Quartiles about 1 ms each side. One trip (`SELECT 1`) is 0.90 ms here. How: `store.read()` sends the workspace and the SELECTs in one psycopg pipeline, used by the membership check, `profiles.read` and the one-statement reads. Floor: 2 trips (the membership check must answer before the page is asked for, ADR-012); now 2. A bare psycopg script doing the same 2 trips takes 3.7 to 3.9 ms, plus /health 4.1 = about 8; the API takes about 10. The other 2 ms (dependency steps on threads, the session cookie, building the JSON) were not split: —. Stays: one check and one page trip; the workspace set on every take; `store.pg` for writes and many-step reads (set, BEGIN, statements, COMMIT). |
| T2 | `/api/graph`: the two Neo4j queries, the sources, and the slowest case | open | |
| T2b | The lists with a second query (decisions, commitments, packs, resolutions, people, requests, attendees): 6 trips to 2 | open | |
| T3 | A question: `candidate_entities`, `vector_search`, the vector sent as text | open | |
| T4 | Memory page: arranging the dots must not hold up the browser | open | |
| T5 | Other pages: script size, number of requests, repeated drawing | open | |
| T6 | A big company: 5,000 passages, 300 meetings, 1,000 decisions; what grows, and why | open | |
| T7 | Starting the API, and the memory it uses | open | |
| T8 | Audit of all changes: bugs, leaks between companies, lost tests | open | |

## Found on the way

| From | What | Evidence | Status |
|---|---|---|---|
| T1 | Two tests in `tests/test_decisions_api.py` fail on Windows: they read a `.ts` file without `encoding="utf-8"` | full gated run: 1727 passed, 2 failed; both pass with `PYTHONUTF8=1` | open; not from T1 |
| T1 | Lists with a second query (decisions, commitments, packs, resolutions), and `list_people`, `list_pending_requests`, `list_attendees`, still use `store.pg`: 6 trips a request for the first four | counted with a proxy between the app and Postgres | now T2b |
| T1 | The dev auto-login opens one more `store.pg` on every request (4 trips), so `scripts/latency.py` with it measures 3 takes, not 2 | `deps.current_session`; flame graph `after/t1-after-meetings.svg` | open; development only |

## Tried, and not kept

| Task | What | Why not |
|---|---|---|
| T1 | Pipeline mode for all of `store.pg` (workspace, BEGIN and the caller's first statement together) | Errors would show up at a later line than the statement that caused them, for every writer. Not tried in code |
| T1 | Sending `set_config` and `BEGIN` as one text to save a trip on every write | Needs psycopg's own BEGIN to be got round, and `conn.commit()` in the middle of a block would change meaning. Not tried in code |

## Handover notes

- T1: a one-statement read uses `store.read(workspace_id, (sql, params))[0]`. Postgres refuses a write there. Writes stay in `store.pg`.
- A test that replaces `store.pg` to catch or fake the database does not catch `store.read`.
- Count trips, not only ms: a hosted database is farther away. The counter is `perf/trips.py` in the scratchpad (signed cookie, dev auto-login off).
- `perf/t1time.py` times two APIs in turns (old on 8011, from a worktree of `b94e986` that you add yourself, as HOW.md says).
- On Windows run the tests with `PYTHONUTF8=1`.
- `ruff` is not installed on this machine. One `latency.py` run was 5 times slow for no reason found; run it twice.

