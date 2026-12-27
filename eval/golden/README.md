# The golden question set

Questions about a made-up company, each with the sentence that proves its answer. We use it to
see if search gets better or worse. No person has checked it until `checked_by` has a name.

## Files

- `corpus.json`: the list of documents (`file`, `title`, `doc_type`, `sensitivity`, `date`).
- `corpus/`: the text of the documents.
- `open.jsonl`: questions you may read while you work.
- `hidden.jsonl`: questions kept back. See the rules below.

## One question (one line of JSON)

```json
{"id":"O001","kind":"lookup","question":"...","as":2,"answer":"one plain sentence",
 "expect":["words a right answer must have"],"forbid":["words that show a wrong one"],
 "evidence":[{"doc":"<title>","quote":"<exact sentence from the document>"}],"checked_by":""}
```

`expect` and `forbid` are a first, rough filter for marking answers: they compare letters, so "two extra
days" and "2 extra days" differ. Nothing scores by them yet, and a person or a judge has the last word.
Search is measured by `evidence` alone.

`kind` is one of: lookup, exact, several_steps, over_time, conflict, same_name, other_words,
no_answer, access.

`as` is how much the person asking may read, from 0 to 4.

- `no_answer`: the documents do not answer it. `evidence` and `expect` are empty.
- `access`: the proof is in a document the person may not read. No passage of it may come back.

## Commands

```bash
python scripts/eval_golden.py check                 # is the set itself right? no database
python scripts/eval_golden.py load                  # put the documents into an EMPTY database
python scripts/eval_golden.py search open           # measure search
python scripts/eval_golden.py search open --save FILE
python scripts/eval_golden.py review --by NAME      # a person checks the questions, one key each
```

`review` shows a question, its answer and the text that should prove it. Press `y` or `n`; every reply is
saved at once, and the next time it goes on where you stopped. The first nine cover every kind. Whoever
reviews `hidden` does not work on search. A question found wrong keeps the reason in `problem`, and
`check` reports it until it is corrected.

`load` and `search` need the databases and the embedding model. No model writes an answer.

## Rules

- Whoever changes the search engine never opens `hidden.jsonl`.
- The hidden set is run seldom, for example before a release. A set that is run often is not
  hidden any more.
- Every run of the hidden set is written down: add a line below with the date, the commit and
  the totals.

## Runs of the hidden set

| Date | Commit | Search | First | In first 3 | In first 8 | MRR@8 | Above clearance |
|---|---|---|---:|---:|---:|---:|---:|
| 2026-12-27 | `d965566` | Original: nearness in meaning | 34% | 59% | 80% | 0.50 | 0 |
| 2026-12-27 | `d965566` | As shipped | 42% | **70%** | 91% | 0.58 | 0 |

64 questions with an answer the asker may read, and 8 about something they may not. Against the original,
the shipped search won 11 questions in the first 3 and lost 4 (p = 0.118, sign test). The original was
rebuilt beside the shipped code, on the index it had. The shipped run is saved in `runs/`.
