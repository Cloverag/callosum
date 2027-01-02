# Two decisions: closing a document, and names with two types

**Status:** 1 was decided by Devguru on 2027-01-02 with the recommendation, and is built (`0045`): founders
and admins may do it, and only who may still read a document sees that it was closed. 2 was decided by Devguru the same day, with D, and is
built. ROADMAP P8.5, rows 30 and 29.

## 1. A document was filed at too low a level (row 30)

**Today.** Somebody files the salary review as "Internal". Everybody can read it, and nobody can close
it: a level is set once, and nothing is deleted.

| Option | What happens | For | Against |
|---|---|---|---|
| **A. Raise the level (recommended)** | A founder or an admin gives a reason and a higher level. The document, its passages and the facts proved by it close together. It can never be lowered | Nothing is deleted. Search, the graph and answers already ask for the level, so they follow. The frozen engine is not touched | Who has read it has read it. What people typed from it, such as a decision or a minute, keeps its own level, so the screen must list those to check. Two databases change, so the step must be safe to repeat |
| B. Withdraw it | A mark hides it from everybody except founders | Also fits a document that is wrong, not only one that is secret | Every place that reads documents needs a second check. Forgetting one is a leak |
| C. File it again, higher | The old version is marked as replaced | Works today | Does not solve it: the old version stays readable, on purpose (ADR-017) |
| D. Delete it | It is gone | Simple to understand | Against the rule that nothing is deleted. Facts lose their proof |

**Recommendation: A.** It is the only one that uses the check every read already makes. An approved fact
that is simply *wrong* is a different question, and A does not answer it.

**Found while building it:** a question about two similar names keeps a quote and a level of its own, so it
had to close too. A newer version closes with the document, because a version is never more open than the one
before it.

## 2. One relationship, two things of the same name (row 29)

**Today.** The memory may hold "Kestrel restructuring" twice, once as a decision and once as a topic. An
approved fact about that name is written to both. The engine finds things by name alone.

**How often.** Counted once, in what a real model suggested for the demo documents: 3 of 62 names had two
types, and 5 of 57 relationships touched one. Each pair came from the same passage of one reply. The effect
is a doubled fact on the map, not a wrong source and not a leak.

| Option | What happens | For | Against |
|---|---|---|---|
| A. Leave it | Doubled facts stay | No work, no risk | The map and some answers repeat themselves |
| B. Match only things that the same passage mentions | A change in the frozen engine | Right for two documents that use one name for different things | It would not have helped in any of the 3 cases, because both came from one passage. Needs the measured baseline before and after |
| C. Make the model name the type at each end of a relationship | New prompt and a new data format | The real cure | The largest change: frozen engine, all extraction measured again, old suggestions have no type |
| **D. Ask the person who approves (recommended)** | The review page says "this name waits as a decision and as a topic" and lets them keep one | Outside the frozen engine, small, and a person decides, as everywhere else | One more question while reviewing. It does not repair what is already approved |

**Recommendation: D now.** Take C up again if the count grows with real documents.
