# Better answers: the plan for A to G

Asked for by Devguru, 2026-12-27. Raghav reviews it: C, D and F change the frozen engine (`rules.md` §1).

**One rule decides what stays.** Each part is measured on the new open test set, before and after, with the
same script. A part that does not help is taken out, and `docs/findings.md` says so.

| Part | What is built | Done when | Needs an AI |
|---|---|---|---|
| A | `eval/golden/`: a second made-up company, about 45 documents and 100 or more passages, **120 open and 80 hidden** questions, each with the exact sentence that proves its answer | A script finds every sentence in its document, and every kind of question has 12 or more | no |
| B | Marking that reads "Raj Malhotra" with an odd space as the same name | Tests; the old files of results stay as they are | no |
| C | Keyword search over every readable passage, joined with the search by meaning | Recall in the first 3 and 8 on the open set | no |
| D | The document's title, kind and nearest heading go into what is indexed, never into the stored text | Same | no |
| E | A re-ranking model | Time on this laptop first. Its download is asked for before it is made | a small one |
| F | A walk of the graph that scores passages (personalised PageRank, as in HippoRAG 2) | Questions of several steps on the open set | no |
| G | A check that each sentence of an answer is backed by the source it cites | Agrees with sentences marked by hand | yes |

Order: B and G stand alone. A comes before any measurement. C, then D, then F, each measured alone.
E last, because the others may leave it nothing to do.

## What came of it

| Part | Result, 2026-12-27 |
|---|---|
| A, B | Built. No person has checked the questions yet |
| C | **Kept.** In the first 3: 62% to 69%. The re-ranker before it had taken 57% to 62% |
| D | Kept. No gain on the open set, a small one when the question names the document |
| E | **Not built.** Tested with a small model, 2.6 to 3.1 s a question on this laptop: no more questions with the right passage in the first 3 than without it (66 of 96 at best, and 66 today) |
| F | **Taken out.** It won 3 questions and lost 7 |
| G | Built. On 60 marked claims the half without AI called 12 of 30 false ones backed; with the AI judge, none. The marked set is small and nobody has checked it |

The figures and how they were made are in `docs/findings.md`.

## The hidden set

- It is written by an agent that knows the made-up company and not the engine. Whoever changes the engine
  does not open `eval/golden/hidden.jsonl`. The script prints totals for it, never a question.
- It is run before a release, not while building. Each run is written down, because a set that is run often
  is no longer hidden.
- **No person has checked either set yet.** Until one has, `checked_by` stays empty and every score says so.

## What can go wrong

| Risk | What is done |
|---|---|
| A search shows a passage above someone's access | The clearance rule is inside the SQL and Cypher, before ranking; a test for each new search |
| Tuned to the test | Equal weights, no tuning on the hidden set |
| The free AI limit (200,000 tokens a day) | Everything but G is measured without an AI |
| Agents overwrite each other | Each has its own files; only one edits `retrieve.py`; nobody but the lead commits |
| Documents already stored have no title in their index | A command indexes them again; until then they are found as before |
