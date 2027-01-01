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
| T2 | `/api/graph`: the two Neo4j queries, the sources, and the slowest case | done, reviewed | 150 reads each, old and new in turns, middle (quartiles): 66.7 (59-74) -> 44.1 (38-50) ms; a second run on a copy with more records 72.7 -> 47.5; /health 4.3 -> 4.4. 8 callers at once, 3 turns: 18.6 to 20.6 -> 23.1 to 24.0 reads/s. Postgres trips 5 -> 2. The JSON is byte for byte the same at clearance 0 to 4, also with small caps. How: the two Neo4j queries run at once (edges filtered to the kept entities in Python; asked again only when the entity cap cut some), rows cross as lists, each chunk id once (1,055 ids -> 465). Queries alone: 43 ms -> 32 at once, 35 compact, 24 both. Floor: bare script with the same 2 Postgres trips and 2 Neo4j queries 26.9 (22.5-31.8), plus /health 4.4, plus the reply to JSON 2.3 = about 34; the API takes 44. Of the 10 left, about 3.5 is joining and sorting in `read_graph`; the rest (FastAPI's threads and reply check, cookie) was not split: —. Stays: PROFILE shows index seeks only (10,931 + 5,349 db hits); Neo4j itself needs 4 to 6 ms a query, most of the rest is its driver unpacking rows in Python; Postgres must name the sources after Neo4j has chosen them. Slowest case: the first read after a start. Neo4j just restarted: first query 2.2 s, next 0.13 s; new API, Neo4j warm: 130 to 330 ms, then 85 to 180. Not changed (T7). One read of 1,500 took 1.1 s, cause not found: —. |
| T2b | The lists with a second query (decisions, commitments, packs, resolutions, people, requests, attendees): 6 trips to 2 | done, reviewed | Trips 6 -> 2, also for meeting material and one pack, decision, commitment or resolution; conflicts 5 -> 2; pack-review 15 -> 11. 150 reads each, copy with 32 decisions, 49 commitments, 60 pack items, ms: decisions 20.3 -> 15.5, commitments 18.6 -> 13.7, packs 18.6 -> 13.7, resolutions 17.9 -> 13.4, attendees 15.3 -> 10.9, material 16.3 -> 12.0, one pack 16.1 -> 11.7, conflicts 13.8 -> 10.6 (quartiles about 1 to 2). Same output at clearance 0 to 4 (516 reads compared). Floor: 2 trips, the membership check first (ADR-012); now 2. Decisions list on the perf data, 200 in turns: bare script with the same 2 trips 5.4 (4.8-5.9), plus /health 3.9 = about 9.3; the API takes 11.1 (10.4-12.0), the rest is the web steps T1 did not split. Full gated suite on empty databases: 1729 passed, 5 deselected. Stays: one check trip, one page trip with the page's 2 statements in it. |
| T3 | A question: `candidate_entities`, `vector_search`, the vector sent as text | done, reviewed | Our part of a question, model replies made up. Old and new in turns, vectors worked out first, 200 questions, middle (quartiles): 100.3 (66-148) -> 61.7 (44-94) ms; same question, old minus new 32 (18-55). The laptop was busy, so ms are rough. With the real embedding call it was 435 -> 362, too noisy to trust. Counts: Postgres trips 11 -> 7, bytes sent to Postgres 88,806 -> 37,228, flame samples for 100 questions 10,270 -> 7,266, ranking 28.7 -> 13.8 ms (120 saved inputs). How: the vector goes as `Vector` (binary); the two searches' statements go in one pipeline; `locate` keeps the compiled pattern of a quote. Same output: 120 open questions at clearance 1 and 4, 19,724 passages and 29,558 facts, no difference (scores too); `eval_golden search open` same totals. Floor: a bare script sending the same 9 Postgres statements and 2 Neo4j queries took 59 (45-91) ms, the new code 91 (65-123), same question in turns, 24 (6-48) apart: mostly the search for fact quotes in the passages (regex) and building the reply. The embedding call comes on top: about 36 ms in a row, about 150 ms after 7 s of rest. Stays: the embedding (one, two if the planner rewrites the question), Neo4j's two queries, 7 trips (4 would be the least; not tried: the other 3 are the workspace set, BEGIN, COMMIT). |
| T4 | Memory page: arranging the dots must not hold up the browser | done, reviewed | The page opens on one decision, which is placed by hand: the dots were arranged at every load and never shown. Now they are arranged in a Web Worker. Old and new in turns, 3 rounds, middle of 5 loads, range of the rounds: page stops changing 1,681-1,793 -> 402-728 ms; script on the page thread 1,035-1,065 -> 135-247; longest freeze 852-886 -> 0-80. With 100 ms of delay (one round): 2,219 -> 1,925, script 1,013 -> 266, freeze 808 -> 85. The picture is the same: 262 of 262 names at the same place, 0 overlapping pairs, wide and phone screenshots alike; drag and Enter work. Also `unstack` makes no arrays: 39-215 -> 21-26 ms in Node, same places. Map of every name: click 3 s after load 118-285 -> 123-278 ms (same); opened from its address, shown at 828-1,796 -> 972-1,826 (up to 140 ms later, the worker has to load); longest freeze 430-918 -> 96-207. A click in the first moment waits for the worker (565-1,228 ms, page alive); before, the button could not be pressed then. One round of the new code was spoiled by other work and is left out for the every-name times. Floor: opening on one decision does no arranging now; an empty page of the app runs 123 ms of script, this one 135 to 247. Every name: arranging itself is about 385 ms in Node (300 steps 360, unstack 23), off the page thread; what still freezes is React Flow drawing 262 boxes at once, not split. Stays: 300 steps (fewer changes the picture), `d3-force` on the page for dragging. |
| T5 | Other pages: script size, number of requests, repeated drawing | done, reviewed | No code changed: nothing tried helps the reader measurably. Before, middle (quartiles) of 7 loads: settled 361 (339-379) to 1,891 (1,194-1,988) ms on a busy laptop, script 94 to 222. "Settled" counts what Next loads ahead for the menu links after the page is there. The page itself (last change inside it) was 260 to 590 ms. Loading ahead on and off, in turns, 20 loads each: documents 473 / 468, meetings 451 / 423, dashboard 561 / 524; with 100 ms delay documents 754 / 712, meetings 662 / 663. So it stays, and clicks stay fast. Floor, an empty page of the app (`/privacy`): 49 requests, 404 KB, 123 (120-127) ms script, settled 423; without loading ahead 20 requests, 316 KB. One load of Documents: HTML 13 ms, scripts until the first API call about 100, API about 60, drawing about 30. Of the requests, 36 script files come from the browser cache after the first page, about 35 are small `_rsc` loads ahead, and 4 are Kaspersky on this laptop (see below). `d3-force` and `@xyflow` load only on Memory; the assistant's views and forms already load only when used; nothing is drawn in a loop (`scrollIntoView` runs once). A meeting's 17 calls: two repeat part of a longer list (`decisions?meeting_id`, `board-members?active=true`), but 15 still need 3 turns of 6 on HTTP/1.1, so not changed; HTTP/2: —. |
| T6 | A big company: 5,000 passages, 300 meetings, 1,000 decisions; what grows, and why | done, reviewed | Pack review: 187 -> 22 ms, 11 -> 3 trips. Open commitments: 158 -> 86 ms. Same output. No new index (none helped enough). The long lists and keyword search are written below. See "T6 details". |
| T7 | Starting the API, and the memory it uses | done, reviewed | Fresh processes, old and new in turns, middle (quartiles), OIDC not configured, Windows only. Start until `/health` answers, 12 starts: 6,066 (6,042-6,108) -> 4,605 (4,557-4,653) ms. `import meridian.api.main`, 14: 5.4 (4.5-5.9) -> 4.0 (2.1-4.3) s. `import callosum.cli`, 10: 1.7 -> 1.1 s. Memory after start 141 -> 122 MB, after 2,000 reads 148 -> 131 (peak 149 -> 131). First `/auth/context` after a start 73 (60-89) -> 33 (21-49) ms; first meetings and graph: inside the noise. Worth: felt at a deploy, a host that wakes, tests and the CLI, not at a click. How: PDF and Word readers and authlib imported on first use (`files.py` still stops the start if a reader is missing; `build_oauth` still runs at start, so a server with OIDC loads authlib as before and gains less, not measured); the TLS context is made by a background thread at start, which also opens one Postgres connection and the Neo4j driver; a database that is down is logged and the API starts. Floor: a bare FastAPI app importing the same libraries (psycopg, pgvector, neo4j, pydantic, httpx, session cookie), 8 starts: 3,120 (3,106-3,126) ms and 100 MB; ours in that sitting 4,563 (4,132-4,628) and 122. Of the import time above that floor, by `-X importtime` (self time, middle of 3, 571 ms): 419 is `meridian` (mostly the route modules building their reply models, 13 to 29 ms each), 50 `callosum`, 28 pydantic, 27 rapidfuzz, 24 numpy, 23 typer. The rest of the 1.5 s of start (app building, interpreter noise) was not split: —. Memory growth: Python's own allocations flat at 73.6 MB from 200 to 1,400 reads (tracemalloc), so no leak there; the working set crept 127 -> 131 MB over 2,000 reads and was 129 to 131 for the last 1,000. A first upload now pays once for the readers (about 0.5 s PDF, 0.3 s Word, one run). |
| T6b | Search by words: weigh passages before sorting them (found by T6) | done, reviewed | `retrieve.py`, `held`. 5,000 passages, questions made of common words, 80 searches in turns, run twice: middle 104 -> 56 and 104 -> 61 ms, slowest 1,088 and 916 -> 130. Same rows in 560 searches on both databases. No gain in the small company (3.3 -> 3.2 ms), nor for questions whose words are rare |
| T9 | The tests: the same checks in less time, here and on GitHub | done, reviewed | GitHub, last 3 master runs: backend pytest 221 to 244 s (1,726 tests in the latest), installing 28 to 30 s; frontend `npm ci` 41 to 49 s, Jest 35 to 38 s, of which `a11y.test.tsx` 32 s (latest run); browser installing 64 to 88 s, tests 38 to 41 s. Done in the copy (`scratchpad/t9`, not committed): the gate test runs its pytest once for both tests (7.6 -> 3.9 s); the axe file is two files, so Jest can run them side by side (longest file 46 -> 28 to 37 s, one file at a time, warm; not measured side by side: —); CI: `pg_isready` every 2 s over TCP, pip and npm installed side by side in the browser job, no second audit in `npm ci`, `--durations=25`. Same counts: 982 ungated and 1,730 gated collected, 90 axe tests with the same names. CI changes are not run: —. Then the database tests: set-up opened 10,435 superuser connections, 277 s of the run. Now one is kept and wiped between uses (`tests/conftest.py`): 16 opened; the whole run 653 -> 342 s, and 328 s in reverse order, 1,761 passed each time. Left: 282 s in the tests themselves |
| T10 | No database connection held while the AI writes; `/history` and document versions in fewer trips; the smaller server findings below | done, reviewed | A made-up slow model (0.5 s embedding, 2 s plan, 5 s answer), 24 questions at once on `callosum_big`: connections held in an open transaction, most 24 and up to 9.9 s each -> most 9 and under 0.1 s; 12 at once: 12 and 9.8 s -> 4 and under 0.1 s. This is about how many people fit, not speed: one question takes as long as before, and lists asked meanwhile too (571 -> 593 ms middle). `/history` 3 statements in one trip; a document's versions one recursive statement. The least for a read is one trip after the membership check. Connecting to a Postgres that cannot be reached: 130 s -> at most 10 s, unless the address says otherwise. Same output: history and versions at clearance 0 to 4 in two databases, and the passages found for the open questions, old and new files identical. `Dockerfile.api` now compiles `meridian/` once; no image was built here |
| T11 | The meeting page reads only its own meeting's records, and long lists come in pages | done, reviewed | Each page now reads only what it shows, and decisions, commitments and documents come 50 at a time with "Showing 50 of 1,000" and "Show more". `callosum_big`, sum of one page's API reads, dev machine, no browser; bytes and rows before -> after, ms middle of 3 rounds (11 repeats each), old and new in turns: meeting (done) 6.6 MB -> 144 KB, 12,532 rows -> 178, 387 -> 159 ms, 15 reads -> 13; meeting (ahead) 6.6 MB -> 223 KB, 12,958 -> 603, 401 -> 171, 16 -> 14; meetings 3.8 MB -> 545 KB, 6,780 -> 1,775, 213 -> 92; decisions 2.8 MB -> 627 KB, 5,406 -> 1,657, 168 -> 94, 3 -> 4 reads; commitments 6.0 MB -> 370 KB, 11,021 -> 1,226, 216 -> 40; documents 662 -> 453 KB, 1,698 -> 1,751 rows, 94 -> 103 ms (no gain in time at 1,000 documents), 4 -> 5 reads; dashboard 6.3 MB -> 561 KB, 321 -> 136; prepare 6.1 MB -> 856 KB, 250 -> 78; resolutions 6.8 -> 1.6 MB, 304 -> 129; minutes 3.4 -> 1.1 MB, 184 -> 86; one document 3.6 MB -> 602 KB, 255 -> 128; assistant "what needs me" 3.6 MB -> 193 KB, 186 -> 57. Writing the short rows with `pydantic_core.to_json`: 13.7 -> 1.2 ms (decisions), 25 -> 1.5 ms (commitments). How near the least: of a meeting's 144 KB, 115 KB is the memory graph. A page read without the web framework takes 12.0 ms (decisions, 50), 6.3 (commitments, 50), 2.7 (documents, 50), and `/health` 4.5; the membership check comes on top, and the rest was not split: —. A small company: the same pages, no extra reads (URLs listed in Jest). Same content: all pages one after another equal the whole list at clearance 0 to 4, also with records added between two pages; lists asked without the new parameters are equal to the old code's (26 lists, 12,693 records). Ties in time are now broken by id. Jest 890 passed, tsc and eslint clean, Python without databases 890 passed and the 3 known failures; `tests/test_list_pages.py` (10 tests) passed against `callosum_big`. `next build` does not work through the `node_modules` link and no browser check was made. Left whole, on purpose: resolutions, minutes, notes, board packs and the documents' "Left out" tab (each groups, picks or counts across all records, so pages need server filters first); the assistant's search and "what was decided" views and the demo page (they search detail and rationale in the browser); the short list of every decision or document by name, read only when a page does not hold them all (links, pickers, "named in your documents"); meetings and the calendar (a few per month). |
| T12 | Find a name on the memory map (asked for by Devguru, 2027-01-01): typos allowed, best five, the map glides to it | done | `lib/find-name.ts`, `memory/find-name.tsx`. In Chrome, 262 names, from a letter typed to the list drawn: 3.7 to 9.1 ms (nine searches). It asks the server nothing, so it cannot show more than the map may. It searches only the names drawn (300 at most) and says so. The list (phones, and "List") also finds misspelt words, only when nothing holds the letters as typed, and says that it is a guess |
| T8 | Audit of all changes: bugs, leaks between companies, lost tests | done | Two rounds, five Sonnet agents, each with its own part. Nothing shown that should not be; what they found is fixed and written below |

### T6 details

Data: database `callosum_big` (container `cal-perf-pg`), two made-up companies, each with about 5,000
passages, 1,000 documents, 300 meetings, 1,000 decisions, 1,500 commitments, 4,500 updates, 100 packs,
3,000 waiting facts, 20,000 audit events. Made by SQL (`perf-t6/seed.sql` in the scratchpad). Neo4j was not
filled, so `/api/graph` at this size is not measured: —. Other agents were working, so ms are rough.

Old and new API in turns, 60 requests each, middle (quartiles):

| Read | Before | After | Trips | Rows Postgres returned | Rows it read |
|---|---:|---:|---:|---:|---:|
| `/api/meetings/{id}/pack-review` | 187 (147-216) ms | 22 (21-25) ms | 11 -> 3 | 4,925 -> 417 | 8,661 -> 2,665 |
| the same, another meeting | 172 (136-206) ms | 18 (16-21) ms | — | — | — |
| `/api/commitments?open_only=true` | 158 (129-210) ms | 86 (78-104) ms | 2 -> 2 | 4,902 -> 1,213 | 7,505 -> 6,004 |
| `/api/commitments` (not changed) | 247 (222-284) ms | 238 (196-271) ms | 2 | 5,997 | 7,505 |
| `/health` | 4.5 ms | 4.5 ms | 0 | | |

- Flame graphs (`perf-t6/before`, `after`): pack review spent 75% in `list_commitments`, 25% building
  update records nobody saw; now most of it is waiting for its trips. Open commitments: building update
  records 28% -> 15%.
- Pack review asked for every update of every commitment and showed none. It now asks for the open ones
  only, with the owner's name, in one statement; the pack's three reads go in one trip.
- A commitments list filtered by status or owner now reads records and their updates in one statement, so
  only the shown ones are read, and both come from the same moment. The unfiltered list is as it was.
- Same output: 242 reads (both companies, clearance 0 to 4, every filter, pack reviews with old, hidden
  and missing documents) are equal; the HTTP replies in the timing are byte for byte the same.
- Floor, pack review: the queries with their rows fetched take 9.3 ms, the whole function 10.7, `/health`
  4.5; the API takes about 20. It takes 3 trips: membership check, latest pack, the pack's 3 reads. 2 would
  mean every statement looking up "the latest pack" itself, and two could then name different packs.
- Floor, open commitments: queries with rows fetched 40 ms, with the records built 58 ms; the API takes 86
  (the rest is writing 909 KB of JSON and the web framework; not split: —). Postgres still reads all
  updates to join (4.7 ms of SQL).

Reads that grow with the company and were left: they send everything, so the page needs all of it.
ms / bytes of one request: decisions 206 / 2.6 MB, commitments 233 / 3.4 MB, resolutions 71 / 631 KB,
minutes 31 / 575 KB, notes 55 / 452 KB, packs 53 / 359 KB, documents 44 / 322 KB, quarantine 40 / 207 KB,
facts 34 / 17 KB (page of 50), meetings 24 / 131 KB. Decisions: queries with rows fetched 95 ms, with the
records built 161. Commitments: 102 and 158. SQL itself is 21 ms and 7 ms of those. Reads of one record
stayed at 10 to 20 ms.

## Audit, round 1 (three Sonnet agents: engine, product API, frontend)

No record shown to somebody who may not read it, no total that gives one away, no test lost. Found and fixed:

| Found | Case | Fix |
|---|---|---|
| A failing read was tried again on every open connection (`store.read`) | the database is out of disk: the query ran 11 times and all 10 open connections were closed | only a lost connection is tried again; `tests/test_read_retry.py` |
| "Show more" could bring old values back | a save, then "Show more" before the list has reloaded; or a document added while more was loading | "Show more" reads what is shown again with it; tests in `paged-lists.test.tsx` |
| A commitment just added could be out of sight | more than 50, and no due date, so it is last | the page goes to it |
| The name search took मीना for मान, and did not find "lukasz" or "小明" | vowel signs were dropped like accents | only Latin-style accents are dropped |
| `GET /api/packs?brief=true&document_id=` ignored the document | no page asks this way | the full list answers |
| No test for the new addresses' filters, or for the map's worker | a filter not handed on would go unseen | `tests/test_list_routes.py`, `map-worker.test.tsx` |
| An old "Show more" error stayed | the next read worked | it is cleared |

## Audit, round 2 (two Sonnet agents: one ran the server against databases, one used the app in Chrome)

Server: 7,648 answers of old and new code compared (37 of the 42 GET paths, clearance 0 to 4, two companies, missing,
hidden and malformed ids): the only difference is the new `document_id` filter. 420 walks through the pages and 120 odd
cursors: right order and totals, only 200 or 422. 3,000 reads on 40 threads for two companies, also with connections
killed: no row of the other company. No record shown that should not be. Found and fixed:

| Found | Case | Fix |
|---|---|---|
| Back lost the reader's place after "Show more" | scroll far down, open a link, press Back: at the top again | the list comes back as long as it was; in Chrome the same pixel on all three lists |
| The last "Show more" dropped the keyboard focus, and said nothing | the button is taken away | the line "Showing 76 of 76" stays and takes the focus |
| A corrected commitment made an extra step for Back and moved the focus | any correction with more than 50 loaded | only when it moved out of sight, and without a step |
| `scripts/flame.py ask` stopped with "too many requests" | its own default settings | the tool lifts the limit for itself |
| The 10 s limit for reaching Postgres ignored `PGCONNECT_TIMEOUT` | an operator who set 3 waited 10 | the setting wins |

Found by the last measurements: the Decisions page of a big company cleaned up 1,002 titles again for every remembered
decision (script 801 -> 294 ms, page still after 1,444 -> 891).

## Found on the way

| From | What | Evidence | Status |
|---|---|---|---|
| T1 | Two tests in `tests/test_decisions_api.py` fail on Windows: they read a `.ts` file without `encoding="utf-8"` | full gated run: 1727 passed, 2 failed; both pass with `PYTHONUTF8=1` | done in T10 |
| T1 | Lists with a second query (decisions, commitments, packs, resolutions), and `list_people`, `list_pending_requests`, `list_attendees`, still use `store.pg`: 6 trips a request for the first four | counted with a proxy between the app and Postgres | now T2b |
| T2 | Still many trips: pack-review 11 (4 reads need the pack's id from the first), `/history` of a decision, commitment or attendee 7, a document's versions 7 (walks the chain one row at a time) | `perf/t2/trips-after.txt` | done in T6 and T10 |
| T2 | A filtered list reads the child rows (stances, updates, votes, items) of every record the reader may see, not only of the filtered ones; pack-review pays this for closed commitments | by design, so that a record changing status mid-read keeps its children; grows with the company | pack-review done in T6 |
| T2 | The Neo4j driver unpacks in Python; Neo4j's own `neo4j-rust-ext` package does it in compiled code | driver decode about 6 to 11 ms of one 64 KB reply; the package was not installed or measured | done, at Devguru's request: `neo4j-rust-ext` (Neo4j's own). Graph read, 60 in each of three turns, middle: 39 -> 26, 30 -> 19, 27 -> 18 ms; the same result |
| T2 | The first graph read after Neo4j restarts takes 2.2 s | `perf/t2/cold.py` | done: the API asks once at start (`graph.ready_the_graph`). First read after a restart of Neo4j and the API 2.49 -> 0.21 s, one run each |
| T1 | The dev auto-login opens one more `store.pg` on every request (4 trips), so `scripts/latency.py` with it measures 3 takes, not 2 | `deps.current_session`; flame graph `after/t1-after-meetings.svg` | done: one trip (`store.read`) |
| T3 | The database connection is held, in an open transaction, while the model writes the planner reply and the answer | `ask._answer` takes `store.pg` around `retrieve.ask` | done in T10 |
| T3 | `candidate_entities` asks for a withheld count and throws it away; the count sorts every passage | `retrieve.vector_search`; about 1 ms at 112 passages, not measured at 5,000 | done in T10 |
| T3 | The embedding call takes about 36 ms in a row and about 150 ms after 7 s of rest | `perf/t3/emb2.py`, `emb3.py`; Ollama or the laptop slowing down, cause not split: — | closed, nothing to fix in our code: measured again, 91 ms after 5 s of rest and 79 right after, inside the spread (30 to 240). The model is already kept loaded for 30 minutes |
| T3 | T3's timing runs added rows to `query_log` of the perf database: 3,135 without a person and about 210 with the dev login | counted after the runs; not deleted | done: all 3,509 rows of that throwaway database were from timing runs; deleted |
| T6 | Keyword search is slow mainly because of a sort on disk, not only because there is no index. In `retrieve._FOUND`, `held` counts with a window before `ts_rank` is worked out, so the sort carries each passage's word list. Change: work out `ts_rank` inside a subquery ending `OFFSET 0`, and count outside it | `callosum_big`, 5,112 passages, made-up words, middle of 7 runs of the search statement: 596 -> 98 ms, 118 -> 69, 88 -> 66 for three questions; the same rows; the 27 MB, 13 MB and 9 MB disk sorts are gone. `perf-t6/ex4.py` | done (T6b) |
| T6 | Both vector searches measure the distance to every passage of the company; the HNSW index is not used. This is T3's withheld count too | `callosum_big`: withheld count 23 ms, `Index Scan using ix_chunk_workspace` then a top-N sort. An approximate index could drop results under a filter: not tried | closed, stays as it is: see "Tried, and not kept" |
| T6 | The meeting page asks for all commitments, all decisions and all meetings to show one meeting; the meetings page asks for all decisions and all minutes for counts | `app/meetings/[id]/page.tsx` lines 90, 404, 474; `app/meetings/page.tsx` 121-122; at this size 3.4 MB and 2.6 MB a read | done in T11 |
| T6 | No list has pages. Decisions, commitments, documents and the rest grow without end | sizes in "T6 details" | decisions, commitments and documents done in T11; resolutions, minutes, notes, packs and "Left out" still come whole |
| T6 | `/history` takes 7 trips and a document's versions 7 to 9 (one row a step). They grow with the chain, not with the company | `perf-t6/new.json` | done in T10 |
| T6 | `test_migration_immutability.py` writes two migration files back with LF, so Windows shows them as changed | after a test run `git status` listed them, with no content change | done in T10 |
| T9 | 3 tests in `test_graph_api.py` (`test_an_answer_with_no_source_is_an_abstention`) are not marked `integration` but need a database: with none they fail; 2 tests in `test_demo_selector.py` then wait 5 s each | ungated run with the database address set to a closed port: 886 passed, 3 failed, 146 skipped; the same before T9 | done in T10: asking takes no connection of its own, so they pass with no database |

| T7 | The Docker image sets `PYTHONDONTWRITEBYTECODE=1` and copies `meridian/` without compiled files, so every start there compiles it again | `Dockerfile.api`; compiling takes 81 ms on this laptop, the server's slower CPU was not measured; a `compileall` line would stop it; no image was built | done in T10 |
| T7 | `callosum.cli` (via `api/demo.py`) and rapidfuzz (via `conflicts.py`) are still imported at start, about 25 ms each | `-X importtime`; too small to change | rapidfuzz done: loaded when names are compared. `callosum.cli` stays: reading the demo people at start stops a server whose demo names nobody, and it costs 25 ms of 4.6 s |
| T7 | If Postgres is unreachable, the background connection at start gives up only after about 2 minutes. It blocks nothing | `_warm_up` with both databases on a closed port: 133 s in all | done in T10 |
| T4/T5 | Kaspersky on this laptop adds its own script (`main.js`, 220 KB) and 3 calls to every page in Chrome; `pages.cjs` counts them in requests and script time. It also counts Next's loading ahead in "settled" | request list in `perf/t4/before0/p.json` | done: `pages.cjs` blocks it. It was only ever in the measuring |
| T11 | The documents page's "Left out" list grows without end and is read on every visit; when it is not empty and the list has more than 50 documents, every document's name is read too | `callosum_big`: quarantine 207 KB, names 98 KB of the page's 453 KB | done: 50 at a time with "Show more", each with its document's name, so the names are no longer read; one document's page asks only for its own; Memory asks only for the count |

## Tried, and not kept

| Task | What | Why not |
|---|---|---|
| T1 | Pipeline mode for all of `store.pg` (workspace, BEGIN and the caller's first statement together) | Errors would show up at a later line than the statement that caused them, for every writer. Not tried in code |
| T1 | Sending `set_config` and `BEGIN` as one text to save a trip on every write | Needs psycopg's own BEGIN to be got round, and `conn.commit()` in the middle of a block would change meaning. Not tried in code |
| T2 | Reading the sources from Postgres while Neo4j works | It needs the chunk ids Neo4j chooses; reading every readable chunk instead grows with the corpus. Not tried in code |
| T2 | Both queries as one Cypher statement | Saves at most one round trip (a trivial query is about 3 ms) and gives up running them at once. Not tried in code |
| T6 | Index on `note_suggestion (result_id)` for `/history` | At 1,000 suggestions a company: 0.39 -> 0.16 ms of about 19, inside the noise. It would cost one index write for each approval and some disk. Tried on `callosum_big`, dropped |
| T6 | Decision stances read once instead of joined to themselves | 13.7 -> 8.0 ms of SQL in a 206 ms request, inside the noise. Not put in the code |
| T6 | `/api/facts`: read the passage text only for the 50 shown | 13.5 -> 12.3 ms of SQL, inside the noise. Not put in the code |
| T2b | The people and access-request lists in one trip with the check that the reader may see them (15 to 11 ms) | Taken out in review: the rows were fetched before the check was looked at. The rule is check first. They stay at 6 trips |
| T3 | One kept HTTP connection to Ollama for embeddings | In a row it was 47 -> 36 ms, but after 7 s of rest 166 -> 151, inside the spread; questions in real use come far apart |
| T3 | Neo4j's graph search at the same time as the passage search | Could save at most about 10 ms of about 60 and adds a thread to a frozen file. Not tried in code |
| T9 | One app and test client shared between tests | Building an app takes 0.4 ms and the first request of a new client 26 ms; the suite makes about 80 kinds of client, so the gain is a few seconds and tests would lean on each other. Measured, not tried in code |
| T7 | Lazy `callosum.cli` in `api/demo.py` and lazy rapidfuzz | About 25 to 60 ms in `-X importtime`, inside the noise of a start. Not kept |
| T4 | Fewer steps for the map (200, 150, 120, 80) or rougher forces (`theta` 1.2) | The picture gets worse: longer lines (middle 420 -> up to 613), more crossings (1,463 -> up to 2,506) or more overlaps before `unstack`. Measured in Node, not put in the code |
| T4 | Arranging in small slices on the page thread | A worker leaves the page wholly free and is less code. Not tried in code |
| T6 | The approximate vector index (HNSW) for the two searches by meaning | `callosum_big`, 15 questions: it lost 94 of 240 right passages, and 49 of 240 when told to look at five times as many; the withheld count was wrong for 12 and 9 of 15. Made-up vectors, so real ones may lose fewer, but a board must not miss a passage to save 14 ms |
| T6 | Both searches in one pass over the passages | 28.7 -> 22.6 ms in the big company, same rows. It would close the way to the index for good, in a frozen file, for 6 ms of a question that takes seconds |
| T5 | No loading ahead of the menu pages | No gain in the time until the page is there (numbers in T5); it would make clicks slower. Not put in the code |

## Handover notes

- T1: a one-statement read uses `store.read(workspace_id, (sql, params))[0]`. Postgres refuses a write there. Writes stay in `store.pg`.
- A test that replaces `store.pg` to catch or fake the database does not catch `store.read`.
- Count trips, not only ms: a hosted database is farther away. The counter is `perf/trips.py` in the scratchpad (signed cookie, dev auto-login off).
- `perf/t1time.py` times two APIs in turns (old on 8011, from a worktree of `b94e986` that you add yourself, as HOW.md says).
- On Windows run the tests with `PYTHONUTF8=1`.
- `ruff` is not installed on this machine. One `latency.py` run was 5 times slow for no reason found; run it twice.
- T2b: send parent and child rows with one `store.read`; choose the children's parents only by columns that never change (level, meeting, decision), never status or owner.
- T2: the gateway asks Neo4j from two threads, so a fake driver must answer by the query, not by turn.
- `perf/t2/dump.py` and `diff.py` compare every changed read between old and new code; `seed.py` adds records to a copy database.
- T3: `vector_search` is one pipeline; read its cursors after the `with`. `ingest.py` also changed (pattern cache), a frozen file that was not on the T3 list.
- T3: gated tests were not run (shared databases). Run `test_engine_evidence`, `test_keyword_search`, `test_candidate_rbac_integration`, `test_graph_tenant_isolation` and the ask tests.
- T3: `flame.py ask` repeats one question, so the embedding comes from memory; `perf/t3/flame_q.py` uses 100 different ones.
- T6: `prep.pack_review` has its own query for open commitments; a new open status must be added there too.
- T6: one new test, `tests/test_commitment_filtered_list.py` (no database). The README test counts need +1. Gated tests were not run: run `test_prep_*` and the commitment tests.
- T6: `perf-t6/routes.py` gives ms, trips, bytes and rows read for every GET route (`COUNT=1` for trips), `dump.py` compares old and new. `callosum_big` is left in place.
- T9: phase 2. About 60 test files each open a new Postgres connection for every set-up statement (`_admin`). Measure that first; if it is big, give them one kept connection. Neo4j has no health check in CI; the jobs with it install for 30 s or more first.
- T9: Jest goes from 66 to 67 suites (same tests). New shared helper `frontend/test-support/a11y.tsx`. The README figures are pinned to an older commit and were not touched.
- T9: to run Jest in a copy without `node_modules`, make a junction to the main one and remove it with `cmd //c rmdir` (never `rm -rf`).
- T7: `llm._TLS` is now `llm.tls()`. `ingest.py` imports pypdf and docx inside `load` (T3 also changed this file). A test that patches `files.docx` must patch `docx.Document`.
- T7: one new test, `tests/test_startup.py` (no database): README test counts need +1. Without database: 889 passed, 146 skipped, 5 deselected. Gated tests were not run: run the ask, intake, file-upload, auth and OIDC tests.
- T7: harness in `perf-t7/`: `m.py N serve|import [wait]`, `floor.py`, `mem.py`, `tm.py`. Times on Linux were not measured; reading certificates and searching PATH are likely cheaper there.
- T4: the map's layout is `memory/arrange.ts`, run by `arrange.worker.ts`; if the worker cannot start it runs on the page (tried with the worker file blocked). Do not name a file in `app/` `layout.ts`: Next takes it as a page layout.
- T4/T5: harness in `perf/t4/`: `p.cjs` (pages; `DELAY`, `BLOCK=av,prefetch`), `mem.cjs` (map clicks, screenshots), `drag.cjs`, `bench.mjs` (layout quality in Node).
- T11: a page is `GET /api/{decisions,commitments,documents}/page`; `next` is the cursor (no OFFSET), `total` and `counts` are over what the reader may see. `?brief=true` gives short rows; write them with `paging.brief_json`.
- T11: a screen that filters, counts or picks from one of these three lists must ask the server (or `brief`), never the loaded 50. `lib/paged.ts` has `usePaged` and `useLinked`.
- T11: new tests `tests/test_list_pages.py` (needs the databases, run it with the gated tests) and `frontend/__tests__/paged-lists.test.tsx`; README test counts need them. Also run the decision, commitment, document, pack and minutes API tests and the browser job.
- T11: harness in `perf-t11/`: `measure.py before|after OUT.json` (run `before` from an export of `4c2ee55`), `floor.py`, `same.py` (pages against whole lists), `dump.py` (whole lists, old against new).
