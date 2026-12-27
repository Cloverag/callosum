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
| Open Postgres | 38 ms | once per `store.pg()` |
| Open Neo4j | 20 ms | a new driver for every question |
| Find passages | 16 ms | now by words too: 67 ms with the vector and the order, for 112 passages |
| Find the names on offer | 30 ms | |
| Walk the graph | 24 ms | |
| Put the passages in order (`rank.py`) | 3 ms | slowest of 76: 30 ms |

Nothing is shown until the last word is written: `llm.py` asks for the whole reply at once
(`"stream": False`). Without the two model calls, a question took about 1,240 ms before the
fix below, and most of that was the two vectors.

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

## Pages and the API

| What | Time | Note |
|---|---:|---|
| `/health` (no database) | 5 ms | |
| `/auth/context` (who is asking) | 101 ms | |
| The app's lists (`/api/decisions`, `/api/packs`, …) | 115 to 204 ms | slowest: `/api/graph` |
| Scripts a page loads | 285 to 297 KB zipped | much the same for all four pages measured |

A list spends about 100 of its 115 to 204 ms finding out who is asking. That matches opening new Postgres
connections at 38 ms each: `store.pg()` opens one every time it is called, and there is no pool (#249).

## What to do, in this order

One part at a time, each measured before and after with the same script.

| # | Change | Expected | Cost and risk |
|---|---|---|---|
| 1 | Show the answer as it is written | The wait for the first words, not for the last. The total stays | Medium. The safety check reads the whole reply, so it has to hold back text that could be a label |
| 2 | Keep Postgres connections open (a pool) and one Neo4j driver | Up to about 100 ms off every request, about 60 ms off a question | Small, but it touches tenant isolation: a connection must forget its workspace before it is used again. Needs the `psycopg_pool` package and a change to the frozen `store.py` |
| 3 | A smaller, faster model for the planner only | Most of the 4.6 s | Small in code. Choosing names could get worse, so it must be measured on the gold questions |
| 4 | Search with the question itself, once, while the planner works | About 35 ms now, so hardly worth it | Small. The planner's search text would no longer be used for passages: measure |
| 5 | Send fewer passages and facts to the model | Less to read, so sooner to start | Small now that passages are in order. Too few loses questions with several sources: measure |
| 6 | Load the heavy parts of a page only when they are opened | A smaller first load | Small. Matters on a phone, hardly on a laptop |

Not worth doing now: speeding up the search, the graph or the ranker. Together they take under
100 ms of several seconds. Keyword search has no index, because Postgres does not use one under row-level
security, so it grows with a workspace: about 580 ms in a made-up one of 5,000 passages. Look again before a
workspace gets that large.
