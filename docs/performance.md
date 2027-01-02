# Where the time goes

Measured 2026-12-27 on Devguru's Windows laptop, Docker limited to 1 GB, with the made-up corpus. The
steps of a question were timed on the branch `feat/rerank-and-latency` (from `dc8a0c2`), the API and the
pages on `12272f1`. Each figure is the middle of six repeats (five for the API) unless it says otherwise.
Another machine gives other numbers; the order of the steps is what to act on. `—` is not measured.

## One question to the assistant

| Step | Time | Note |
|---|---:|---|
| The model picks names and a search text (the planner) | **4,641 ms** | middle of 353 calls with `gpt-oss:120b-cloud`, `eval/results-v2.csv`; one in ten took over 7,244 ms |
| The model writes the answer | — | needs the normal model; about 18,000 letters are sent for "Who opposed Pricing Model B, and why?" |
| Turn text into a vector, **twice** | 2 × 535 ms, **now 2 × 35 ms** | `bge-m3` on the laptop's graphics card. Fixed 2026-12-27, see below |
| Open Postgres | 38 ms, **now 0** | was once per `store.pg()`; kept open since |
| Open Neo4j | 20 ms, **now 0** | was a new driver for every question; one is shared since |
| Find passages | 16 ms | now by words too: 67 ms with the vector and the order, for 112 passages |
| Find the names on offer | 30 ms | |
| Walk the graph | 24 ms | |
| Put the passages in order (`rank.py`) | 3 ms | slowest of 76: 30 ms |

Without the two model calls, a question took about 1,240 ms before the fixes below, and most of that was
the two vectors.

### Done: the answer appears while it is written

Decided by Devguru, 2026-12-27. `POST /api/ask` with `Accept: application/x-ndjson` sends a line for each
step as it begins, a line for each piece of the answer, and last the whole answer with its sources. The panel
and `callosum query` both show it. Without that header the route answers in one piece, as before.

**The step it is on, in one line:** "Working out what to look for", "Looking up Pricing Model B", "Reading 9
passages about Pricing Model B", "Writing the answer". This makes no answer faster; it shows the wait moving.
Each line is a step the server has really begun, and names only what that reader may see.

The first thing sent is 2 KB of blanks. Without it, Chrome on Devguru's laptop got the steps only together
with the first words, 3 s late: something between the site and the page kept small pieces back.

**What it costs.** The check for an answer that repeats its instructions or its source labels reads the whole
reply. Now a sentence can be on the screen before the check refuses the reply; it is then taken away. No part
of a label or an instruction is ever shown: text that could be the start of one is held back until it is not.
What a reader may see does not change, because the model is only ever given what that reader may read. An
answer that breaks off is taken away too, since half of one can say the opposite of the whole.

### Done: the same question again is answered from memory

A reply of the model is kept for an hour, under everything that was sent to get it. So nothing goes stale: the
search still runs each time, at the reader's clearance as it is now, and a new document, a new fact or a lower
clearance changes what is sent, and the model is asked again. Kept in the API's own memory, at most 500, never
on disk, and per person: a fast answer must not tell one member that another asked the same. A refused reply
is not kept. An evaluation never uses it.

| "Why did we reject Pricing Model B?" | Sources found | First words | Whole answer |
|---|---:|---:|---:|
| First time | 3.1 s | 3.6 s | 4.1 s |
| Again | 0.12 s | 0.12 s | 0.13 s |

One run each, through the site, with `gpt-oss-120b` on Groq's free plan, which writes very fast: the last
column is only 0.5 s behind the first words there. **With the normal model it was not measured** (its free use
was spent), and there the gain should be larger, because it writes more slowly.

### Done: 0.3 s off every call to a model

Reading the security certificates took 243 ms, and `httpx.post` did it again for every request. The model
itself needed 40 ms. `llm.py` now reads them once: one vector takes 35 ms, against 334 ms before in the
same hour (middle of 10 and of 8). A question makes four such calls, two vectors and two replies, so it
should save a little over a second. That sum was not measured end to end.

### Done: search no longer counts the same thing thousands of times

When a company has just filed many documents, Postgres has no statistics on them and chose a plan that
counted the readable passages again for every match. Over 5,000 made-up passages a normal question took
3.4 s and one of 4,000 letters 75 s. Counted once (`d965566`): 0.1 s and 1 s.

### Done: the search update does not stop the app

Migration `0036` first rewrote every stored passage with everyone locked out: 18 s for 15,000 of them on a
laptop, and more with every document. It now adds two empty columns, 11 ms for the same 15,000, and
`callosum reembed` fills them one document at a time while people work. Until that has run, old documents
are found by meaning only. If someone is waiting for an answer at that moment, the migration gives up after
5 s with nothing changed, and is run again.

### Done: open connections are kept

See the next part. Without the two model calls a question took 216 ms before and 148 ms after, and 79 ms
of that is the two vectors (middle of 10, the demo corpus, a model that answers at once in place of the real one).

## Pages and the API

Four reviewers (AI agents, reading the code) looked for slow spots in the API, the pages, the AI path and
the deployment. What follows was then measured on `68f8301` (before) and on the branch `perf/latency`
(after), on the same laptop in the same hour, 27 December 2026.

### The API

| Read | Before | After |
|---|---:|---:|
| `/health` (no database) | 1.9 ms | 3.6 ms, noise: nothing in it changed |
| `/auth/context` (who is asking) | 32 ms | 9 ms |
| `/api/meetings`, `/api/decisions`, `/api/commitments`, `/api/documents`, `/api/facts` | 63 to 74 ms | 15 to 17 ms |
| `/api/graph` | 106 ms | 38 ms |
| The 8 reads of the dashboard, asked at once | 209 ms | 60 ms |

Over HTTP on one machine, middle of 30 (15 for the dashboard). `scripts/latency.py` measures it again.

**What it was.** Every request opened two Postgres connections, and each asked the database four questions
about its types before the first real one. Now `store.pg()` keeps up to ten open and uses them again, and one
Neo4j driver serves every read. No package was added.

**How near it is to the least possible.** A list cannot be faster than the web framework plus its bare
queries on one open connection: 8 ms here. It takes 15. The other 7 ms are:

- the person is checked in a transaction of its own, before the page's queries, on every request. That is a
  decision (ADR-012): a removed member is out at once. It stays;
- the workspace is set each time a connection is taken, twice per request. That is what keeps companies
  apart on a shared connection. It stays;
- turning rows into checked JSON.

`/api/graph` is about 15 ms of graph queries and grows with the number of mentions. Measure it again when a
workspace has thousands of names.

**What keeps companies apart.** A connection is used again only if its last request ended well. It is told
its workspace before anyone can use it, outside a transaction, so that no rollback brings the old one back.
`tests/test_connection_reuse.py` tries it: two companies in turn on one connection, a rollback, a workspace
chosen halfway, an error, a killed connection, 14 at once, a column added in between. Do not put PgBouncer in
transaction mode in front of this: it would mix the workspaces of two callers.

### From a click to the finished page

In Chrome, on the built site, with 100 ms of internet delay added to every request, until no placeholder is
left. Middle of three (five for "a meeting" before). The pointer rests on the link for 0.3 s first, as a
hand does; the old version loaded nothing in that time, so it was measured without.

| Click | Before | After | At least, with 100 ms of delay |
|---|---:|---:|---|
| A meeting | 1,058 ms | 422 ms | about 200: one trip for the data |
| A document | 791 ms | 398 ms | about 200 |
| Prepare meeting, from the dashboard | 676 ms | 288 ms | about 250: two trips, the second needs the meeting |
| Memory | 504 ms | 210 ms | about 200 |
| Dashboard | 371 ms | 260 ms | about 200 |
| Meetings | 252 ms | 169 ms | about 160 |

"At least" is an estimate: trips × 100 ms, plus the API above, plus drawing.

- **Steps became one step.** A meeting's parts asked for their data only after the meeting had arrived. Now
  everything is asked for at once, and an answer that arrived less than 0.3 s ago is shared, not asked again.
- **Links into a record load ahead** when the pointer, a finger or the keyboard reaches them.
- **A hidden 300 ms.** React keeps a placeholder up for 0.3 s even if the part arrives 10 ms later. The
  memory map no longer goes through it.
- **Nobody signed in?** The server no longer asks the API who it is before the browser asks the same.

A meeting and a document stay above the least because this test speaks HTTP/1.1, where a browser asks six
things at a time, and a meeting needs 14. A host with HTTP/2 has no such limit; that was not measured.

| Also | |
|---|---|
| Scripts a page loads | 285 to 297 KB zipped, measured on `12272f1`, much the same for all four pages |

## Done: a long document is read by two readers at once

A long note or document is cut into parts, and the model used to read them one after another. Now two are
read at a time (`documents.read_parts`), and plain code puts the results together in the order of the text. So
what is suggested, refused or marked unread does not depend on which reader ends first. No second model joins
the results: it could change a quote, and every quote must be in the source word for word.

**Why two.** Ollama's [pricing page](https://ollama.com/pricing) (read 2026-12-27) allows three requests at a
time on its smaller plans and ten on Max; the rest wait in a queue, and a full queue refuses. Two leave one for
a person who asks something meanwhile. The two are shared by everything being read, part by part, so a short
note need not wait for a long document to end. `MERIDIAN_READ_AT_ONCE`, set where the API runs, changes it.

**Expected: half the time** for a document of many parts. The time with a real model is not measured: —. A part
the provider refuses is still marked unread, with its retry.

## Done: everything again, with flame graphs (1 January 2027)

A flame graph shows which function the time goes to. `scripts/flame.py` draws one of the API, a question, the
start, or a page. What follows compares `b94e986` (start) with the branch `perf/flame-graphs`, on Devguru's
laptop, each task's own measurements in [`task.md`](../task.md). "Big company" is a made-up one: about 5,000
passages, 300 meetings, 1,000 decisions, 1,500 commitments.

### What was slow, why, and what it takes now

| What | Why it was slow | Start | Now | Least possible here |
|---|---|---:|---:|---:|
| A list (meetings) | 8 trips to Postgres for one page of rows | 17.9 ms | 11.5 ms | about 8 to 9 ms: the web framework and 2 trips |
| Who is asking (`/auth/context`) | 9 trips | 19.1 ms | 12.0 ms | 1 to 2 trips |
| The memory graph | two Neo4j queries one after the other, rows sent as whole records | 94 ms | 60 ms | about 34 of 44 ms, in a quieter hour |
| Reading the graph out of Neo4j (part of the row above) | the driver unpacked replies in Python; now in compiled code, `neo4j-rust-ext` | 27 ms | 18 ms | — |
| The first graph after a restart of Neo4j and the API | Neo4j plans the query for the first time; now the API asks at start | 2.5 s | 0.2 s | — |
| Our part of a question, small company | 11 trips, the vector sent as text, quote patterns made again | 76 ms | 42 ms | about two thirds of it is queries |
| The same, big company | the same, and words sorted on disk | 160 ms | 105 ms | — |
| The slowest search by words, big company | each passage's word list carried through a sort | 916 and 1,088 ms | 130 ms | — |
| Checking a board pack, big company | read 1,000s of updates and showed none | 187 ms | 22 ms | 11 ms, and the web framework's 4.5 |
| Decisions, big company | sent all 1,000 (2.5 MB) | 268 ms | 30 ms, 126 KB | 12 ms, the framework and the membership check |
| Commitments, big company | sent all 1,500 and their updates (5.8 MB) | 532 ms | 52 ms, 357 KB | — |
| One meeting's decisions and work, big company | read every commitment and decision to show a few | 550 ms | 28 ms, 9 KB | 4 trips, two of them the membership check |
| Opening Memory | arranged 262 dots on the page's own thread, and did not show them | 1,681 to 1,793 ms | 402 to 728 ms | 423 ms: an empty page of the app |
| The page freezing while Memory opens | the same | 0.87 s | 0 to 0.08 s | 0 |
| Opening Decisions, big company | 1,002 titles cleaned up again for every remembered decision | 1,444 ms (after the paging) | 891 ms | — |
| Starting the API | file readers and sign-in code loaded before anybody needs them | 6.1 s, 141 MB | 4.6 s, 122 MB | 3.1 s, 100 MB: an empty app with the same libraries |
| All tests with databases | 10,435 connections opened for set-up, 277 s | 653 s | 342 s | 282 s of it is the tests themselves |

Middle values. The reads and questions were measured with the start and the present code in turns, 20 to 60
times each. Single tasks measured in another hour give other numbers; compare within a row only.

**People at once.** A question used to hold a database connection, in an open transaction, while the model
thought. With a made-up slow model and 24 questions at once: 24 connections held, up to 9.9 s each. Now none is
held while a model is asked. One question is not faster through this; more people fit.

### Can it be faster still?

Not by much without giving something up, and this is where the rest goes:

- **The membership check on every request** (one trip). It is a decision (ADR-012): somebody removed is out at once.
- **The workspace set each time a connection is taken.** It travels with the query now, so it costs no trip.
- **The web framework**, 4 to 5 ms for a request that does nothing.
- **Neo4j's two queries**, about 18 ms at once.
- **The two vectors of a question**, about 36 ms each when the model is warm.
- **The AI model**, seconds. It is still nearly all of what a person waits for, and none of this touches it. See
  the last part.

"Least possible" is a bare script sending the same queries, or an empty page or app. It is not a proof that no
other design could be faster.

**No gain, and said so:** the Documents page sends less (662 to 453 KB) but takes as long (94 and 103 ms). The
dashboard, calendar, packs and meetings pages of a small company take as long as before, within the noise of
this laptop. What was tried and taken out again is listed in `task.md`.

**The same answers.** Two audit rounds looked for what this could have broken. Old and new code were asked the
same things and the replies compared: 7,648 API answers at every clearance for two companies, 560 searches by
words, 120 questions with 19,724 passages, every history and version chain. The intended differences: records with
the same time now keep one order, and long lists come 50 at a time. What the audits found is in `task.md`, and fixed.

## Done: once more, after P7, P8 and two audits (2 January 2027)

The code before P7 (`0fa12ca`) and the branch `fix/p8-5`, in turns, twice 20 times each, on the same laptop.
The same big made-up company; the new code also had 2 pieces of evidence per decision, 2 messages per
commitment and 200 passed decisions without work. Called inside one process, without the network.

| Read, big company | Before P7 | Now | |
|---|---:|---:|---|
| Who is asking, and the meetings | 15 and 26 ms | 16 to 18 and 25 to 30 ms | the same, within the noise |
| Decisions, a page of 50 | 35 ms | 39 to 49 ms | topic, owner and date came with P7 |
| Commitments, a page of 50 | 28 to 31 ms | 31 to 35 ms | 110 to 149 KB: what was sent about each |
| Facts to approve | 33 ms | 41 ms | now also how many each document has, 40 KB for 1,000 documents |
| Checking a board pack | 24 to 28 ms | 83 to 88 ms | now also what changed since the last meeting, here 1,000s of changes, 773 KB |
| The memory graph | 53 to 86 ms | 64 to 174 ms | too much noise to say; Neo4j's part alone below |
| Your commitments, 120 open | — | 19 ms | 2 trips, like any list |
| Passed decisions without work, 200 | — | 20 to 23 ms | 2 trips |
| One decision with everything round it | — | 18 to 21 ms | 2 trips, for 8 questions |

| Made faster | Why it was slow | Was | Is |
|---|---|---:|---:|
| Searching the decisions | the words of every decision were worked out again, twice. `0043` keeps them beside it | 181 ms | 23 to 27 ms |
| Facts to approve | the second audit's fix sent the counts once with every row | 98 ms | 41 ms |
| Which names a reader may see, 3,000 names | the second audit's fix looked once per name; now once | 167 ms | 65 ms (82 before the fix) |
| Opening Prepare | drew 573 unfinished items and 1,000s of changes. Now the first 30, and the rest when asked | 1,303 ms | 795 ms |

Pages in Chrome, middle of 5: Settings, nearly empty, 544 ms; a decision 719; Commitments 731; Dashboard 797;
Decisions 1,151. So a page takes 0.2 to 0.6 s on top of an empty one. A small company was not measured again.

## Done: the newest part of P8.5 (2 January 2027)

The last measured version (`2e9675b`) and `b9d1a63`, in turns, twice 12 times each, on the same laptop and the same big
made-up company. Called inside one process, without the network. The database was at `0045` for both.

**No slower.** Twelve reads that both have, among them who is asking, the facts to approve (37 to 42 ms before, 39 to 40
now), a page of decisions, one decision, duplicate names, packs and resolutions. The question about a name with two types
is in the facts read and takes about 4 of its 12.7 ms in the database.

| Made faster | Why it was slow | Was | Is |
|---|---|---:|---:|
| What a director's home page asks about votes and positions | it loaded every decision and resolution to count the open ones | 273 to 299 and 54 to 55 ms, 3.5 MB | 65 to 83 and 44 to 46 ms, 0.8 MB |
| Turning a fact down | it opened a connection to the graph each time | 45 to 51 ms | 20 to 25 ms |
| 20 names approved one by one, 1,000 names in the memory | each compared all names, side by side | 20 comparisons, 4.4 s of processor | 12 comparisons, 1.4 s |

Looked at and left: approving 50 ticked facts takes 1.2 to 2.6 s, because each is approved on its own, in both stores,
so that one that fails does not take the others with it. Comparing names is in the frozen engine. Also left: an answer
that cites nothing reads the record once now and not twice, counted in a test and not timed.

Later that day, pages in Chrome, middle of 5, until nothing on them changes: Settings 288 ms, facts 346, calendar 355,
Commitments 356, memory 396, documents 418, Dashboard 482, Decisions 482 (slowest 765), one meeting 526, the list of
meetings 764 (slowest 845). They are lower than the times above for the same pages, and the laptop was less busy, so
the two are not a comparison. Not measured: the API read behind a page of commitments. `scripts/flame.py` counted the server's own start
as part of a request; it does not any more, so a graph drawn before today shows too much of Neo4j.

## What is left, in this order

The blank wait is now the planner, and what the model thinks before its first word. Nothing else in a
question is worth work before those.

| # | Change | Expected | Why it is not done |
|---|---|---|---|
| 1 | Let the planner think less, or give it a faster model or host | Most of its 4.6 s. The same model on Groq, told to think little, planned in 0.5 to 0.7 s (three calls) | It chooses the names a search starts from, so it could make answers worse. Needs a run on the gold questions |
| 2 | Let the model think less before it answers | — | Same: measure the answers, not only the time |
| 3 | Send fewer passages and facts to the model | Sooner to start | Too few loses questions with several sources: measure |
| 4 | Show the last known list at once on a return, then refresh it | One trip per return | Somebody whose access was just lowered would see the old text for that moment |
| 5 | Put the site, the API and the databases in one region | — | A setting of the host. The repository names no region; look at the live demo |

Not worth doing now: speeding up the search, the graph or the ranker. Together they take about
50 ms of several seconds. Keyword search has no index, because Postgres does not use one under row-level
security, so it grows with a workspace: in a made-up one of 5,000 passages the slowest took about 130 ms. Its approximate vector index is not
used on purpose: it lost 94 of 240 right passages in a test with made-up vectors. Resolutions,
minutes, notes and board packs still come whole, and will need pages when a company has thousands.
