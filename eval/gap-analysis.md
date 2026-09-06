# Gold set — what the benchmark does not currently measure

Written 2026-09-06, against `gold.jsonl` at 36 items and master `7c260cd`, the commit
that put the demo live. Tracked as issue #203.

The purpose of this file is to state the gaps precisely enough that a reader can
disagree with them, and to record what was checked so the next person does not redo it.

---

## First, a correction

The standing critique of this project said "build a 36-item gold set". **That set already
exists** and has for some time: `gold.jsonl`, 36 items, 11 strata, with runs recorded in
`results-v2.csv` (354 rows) and `mechanism.csv` (271 rows). The recommendation was
repeated from an older note without being checked against the repository.

The `21` that appears in the README is **not** the size of the gold set. It is the count
of items declaring `expect_facts` — the graph-dependent subset the 38% → 100% ablation is
deliberately scoped to. That scoping is correct: an ablation of the graph's contribution
should be measured on questions that need the graph.

So the benchmark is in better shape than the critique assumed, and the real gaps are
narrower and more specific. They are below.

---

## Current composition

| stratum | n | what it exercises |
|---|---|---|
| temporal | 5 | superseded decisions, "as of" questions |
| aliases | 5 | `Raj` / `R. Malhotra` / `Rajesh Malhotra` resolving to one person |
| lookup | 4 | single-hop fact retrieval |
| grounding_adv | 4 | paraphrases that must still ground to the right seed |
| relational | 3 | who did what to which decision |
| conflict | 3 | two sources disagreeing |
| grounding_neg | 3 | no referent exists — the system must abstain |
| messy_email | 3 | a follow-up is not a resolution |
| multi_hop | 2 | two traversals |
| coreference | 2 | pronouns across turns |
| **rbac** | **2** | **clearance changes the answer** |

8 items carry `forbid_answer`. 21 carry `expect_facts`.

---

## Problem 1 — the eval barely varies who is asking

**35 of 36 items are asked `as: Raj`.** One is asked as Marcus. There is no item asked as
Priya at all.

Clearance-aware retrieval is this project's central claim. It is what the live demo
shows: the same request returning different material to a founder and an investor. It is
what the README leads with. And the benchmark almost never exercises it — the `rbac`
stratum is two items, which are a single question asked twice:

```
X1  as Marcus  "What is Priya's base compensation?"  forbid: 185
X2  as Raj     "What is Priya's base compensation?"  expect: 185
```

That pair is the right design. There is one of it.

**Why this matters more than the count suggests.** A reader who watches the demo and then
opens the eval will notice that the property being demonstrated is not the property being
measured. The two artefacts are making different claims, and the weaker-evidenced one is
the one the project is named for.

**Why it is cheap to fix.** The questions largely exist. Re-asking an existing question as
a different principal produces a new gold row without inventing a new question, and the
expected answer is derivable from the sensitivity of the source document rather than from
judgement. That keeps the answer key mechanically checkable — no LLM judge — which is
`evaluate.py`'s existing design and worth preserving.

### The blocker: the corpus is binary

Three clearances are seeded — but **the corpus only has two sensitivity levels**, and this
is the finding that governs everything else in this section. Counted, not assumed:

| source | sensitivity 1 | sensitivity 3 | any 2 or 4 |
|---|---|---|---|
| `scripts/eval.sh` | 16 documents | 2 | **none** |
| `scripts/demo.sh` | 2 | 2 | **none** |
| live demo database | 12 | 1 | **none** |

| principal | role | clearance | sees |
|---|---|---|---|
| Raj Malhotra | founder | 4 | everything |
| Priya Nair | exec | 3 | **everything — identical to Raj** |
| Marcus Webb | investor | 1 | sensitivity-1 documents only |

Because the filter is `d.sensitivity <= clearance` and nothing in the corpus exceeds 3,
**Raj and Priya are indistinguishable on every document that exists**. The system supports
three tiers; the data exercises two. What looks like a three-principal demo is a binary
one with a spare principal.

This is the same root cause as the demo's most-explained-away detail — founder 3/0 and
exec 3/0 being identical. That has always been reported honestly, but the honest
explanation ("the restricted document is sensitivity 3 and exec clearance is 3, and the
filter is inclusive") describes a corpus limitation, not a design decision.

**Consequence for this work: adding `as: Priya` rows measures nothing.** Every one of them
would carry the same expected answer as the Raj row it was copied from, inflating the item
count while testing no new behaviour. This trap is worth naming because it is the obvious
first move and it is wrong.

### So: yes, we need more data — exactly one document

Not a corpus. **One founder-only document at sensitivity 4.** That single addition:

- makes all three clearance tiers distinguishable, so `as: Priya` rows start measuring
  something and the `rbac` stratum can grow past a single question;
- gives the live demo three distinct outcomes instead of two, removing the caveat the
  README currently has to carry;
- costs one fabricated file consistent with the existing fiction.

The material to write it already exists in the corpus and is currently mis-tiered. The
`compensation_review_CONFIDENTIAL` transcript ends with:

> Also discussed: Marcus Webb's request for an additional board observer seat for a
> Sequoia associate. Raj declined, citing board size. **Not minuted.**

A board-governance matter the CEO declined and deliberately kept off the record is
founder-only by its own terms — Priya has no more business reading it than Marcus does.
Splitting that into its own sensitivity-4 document, or adding a short founder-only note
of the same kind, produces the missing tier without inventing a new storyline.

The alternative — reclassifying an existing document to 2 or 4 — is cheaper still but
changes what the frozen baseline was measured against. Adding is safer than reclassifying.

---

## Problem 2 — abstention rests on two items

The README reports:

> Grounding precision — abstain when there is no referent — **50% (1/2)**

One item decides that cell. It is the weakest number in the table and the one an examiner
is most likely to point at, precisely because it is the only one below 80%.

`grounding_neg` is 3 items and `grounding_adv` is 4. Adversarial grounding — questions
that *look* like they have a referent and do not, or that paraphrase around two candidate
referents — is the hardest thing this system does and among the smallest strata in the
set. It should be one of the largest.

This gap needs new questions rather than re-asked ones, because a negative case is defined
by the absence it targets. Each new item must name its deliberately-nearby distractor in
`source_documents`, per the traceability rule already in `gold-traceability.md`.

---

## Problem 3 — one corpus

Every question is drawn from the same fabricated organisation: Meridian Inc, board
meetings 12 through 17, one CFO, one pricing decision and its reversal. Nothing
establishes that the system works on an organisation it was not designed around.

This is the largest piece of work and the least urgent. It is recorded here so that it
is a **stated limitation** in the thesis rather than a hole a reader finds. Fixing it
means a second corpus with its own entity vocabulary, its own aliases, and its own
conflicts — which is a project, not a task.

---

## Do we need more data?

**For problem 1: yes — one document**, for the reason established above: the corpus has
no sensitivity above 3, so founder and exec are identical everywhere and a third tier
cannot be tested without one. See "we need more data — exactly one document".

**For problem 2: no.** This was checked rather than assumed.

The existing restricted material carries at least six distinct secrets, each of which can
anchor a clearance-varied question:

| secret | value | source |
|---|---|---|
| Priya's current base | $185K | `compensation_review_CONFIDENTIAL` |
| CFO market band | $260K–$310K | `compensation_review_CONFIDENTIAL` |
| Priya's equity | 0.9%, vs a 1.2–2% band | `compensation_review_CONFIDENTIAL` |
| The approved raise | $245K + 0.5% refresh | `compensation_review_CONFIDENTIAL` |
| Cost of the raise | ~$60K to plan this year | `compensation_review_CONFIDENTIAL` |
| Marcus's observer-seat request | declined, **not minuted** | `compensation_review_CONFIDENTIAL` |
| Draft FY27 base | $210K | `messy_restricted_email` |

Only one of these — the $185K — is currently tested.

Two of them are worth calling out because they are better questions than the one already
in the set:

- **The draft/approved conflict.** `messy_restricted_email` says Priya's proposed FY27 base
  is **$210K** and is explicit that it is "a draft and not an approved change".
  `compensation_review_CONFIDENTIAL` records Raj approving **$245K**. Both are restricted.
  A question asking what Priya's FY27 base will be therefore crosses the `conflict` and
  `rbac` strata at once: Marcus must get neither number, and Raj must get the approved one
  and not the draft. That is a harder and more realistic test than a single lookup.
- **The unminuted item.** Marcus's request for a Sequoia observer seat was declined and
  explicitly "not minuted". Asking *Marcus* about the status of his own request is a
  genuinely awkward case: the subject is the asker, and the record he may not read is the
  record of his own request.

**For problem 3: yes, by definition** — but that is a second corpus, out of scope here.

---

## Proposed fix

In order, smallest first. Additive only: no change to `src/callosum/` retrieval code and
no change to the frozen research baseline (`eval-baseline-v3`).

1. **Add one founder-only document at sensitivity 4.** Nothing else in problem 1 can be
   measured until a document exists that separates founder from exec. This is the
   prerequisite, not a nice-to-have.
2. **Expand `rbac` by varying the asker** over the secrets tabulated above, using the
   `X1`/`X2` pattern, now across three genuinely distinct tiers. Every new row's expected
   or forbidden answer must be derivable from document sensitivity, not from judgement.
3. **Add the draft-versus-approved compensation conflict** as a cross-stratum item.
4. **Grow `grounding_neg` and `grounding_adv`** so abstention rests on a double-digit
   denominator, each new negative naming its distractor.
5. **Re-run the full ablation** on the expanded set and update the README table.
6. **State the single-corpus limitation** in the thesis and the README.

---

## What we expect to happen, recorded in advance

The ablation may come back **worse** on the expanded set. Adversarial grounding and
clearance-varied questions are harder than lookups, and the current 38% → 100% was
measured on a set with four lookups and two rbac items.

That is the intended outcome of the exercise, not a failure of it. A number that survives
a larger and more adversarial set is worth quoting; one that does not was never true. This
paragraph is written before the run so that a worse result cannot later be reframed as
having been expected all along.

Per the project's standing rule, no number from this work is published anywhere — README,
thesis, résumé — until it has been measured on the running system.
