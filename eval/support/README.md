# Is each sentence backed by its source?

`scripts/eval_support.py` reads an answer with numbered sources. For each sentence it asks:
does the cited source really say this?

```
python scripts/eval_support.py marked --no-ai     # the marked set, no AI
python scripts/eval_support.py marked             # the marked set, with the AI judge
python scripts/eval_support.py answers FILE.jsonl [--no-ai] [--save OUT.json]
```

One line of a file is one answer: `id`, `question`, `answer`, `passages`, `facts`.
A number in the answer counts the passages first, then the facts.

## Two checks

- **Without AI.** Every number, date and capitalised name in a sentence must be in a source that
  the sentence cites.
- **With AI.** A model reads the sentence and only its cited sources. It must copy the words that
  prove it. If those words are not in the source, "supported" becomes "not proven".

A sentence is "backed" only if it has a citation and passes both checks.

## The figures

- **faithfulness**: share of claims that are backed.
- **citation precision**: share of citations that back their sentence. Without AI this only means
  the source holds one of the sentence's numbers or names.
- **claims with a citation**: share of claims that name a source at all, right or wrong.
- **answers with an unbacked claim**: how many answers have at least one.

A claim with no citation counts as not backed, even if it is true.

## The marked set

`marked.jsonl` has 14 made-up answers and 64 marked sentences: 30 backed, 26 not backed,
4 partly and 4 that claim nothing. One AI agent wrote the sentences, the labels and the checker.
**No person has checked them**, so `checked_by` is empty.

Without AI (27 December 2026):

- agreed on 48 of 60 claims;
- **not backed but called backed: 12 of 30** (the dangerous mistake);
- backed but called not backed: 0 of 30;
- sentences that claim nothing and were left out: 4 of 4.

The set is small and easy. Real answers reword more, so expect more false alarms there.

With the AI judge (gpt-oss-120b on Groq, 27 December 2026, code at `3ec7a19`):

| | Agreed | Not backed but called backed | Backed but called not backed |
|---|---|---|---|
| Judge alone | 59 of 60 | 1 of 30 | 0 of 30 |
| Judge and number check | **60 of 60** | **0 of 30** | 0 of 30 |

This was one run, on sentences written by the same agent that wrote the checker. It shows that the judge
sees a reversed meaning. It does not show how it does on real answers: that run stopped at the free
limit after 5 of 8 answers.

## What the check without AI cannot catch

- A reversed meaning: "approved" for "rejected". The names and numbers are all there.
- A made-up statement with no new name or number.
- A wrong person, when that person is also named in the cited source.
- A number that is in the source but belongs to something else. Units are ignored: "58" matches "58%".

It can also raise a false alarm: a full name where the source has only the first name, a total the
answer worked out itself, or a capitalised word it takes for a name.

The AI check has limits too. It proves that the copied words exist, not that they mean what the
model says. A model can still be wrong.
