# P6 exit gate — evidence packet — DRAFT, NOT READY TO SIGN

| | |
|---|---|
| **Phase** | P6 — Live meeting context and controlled capture |
| **Pinned master SHA** | — (set once the pull request that completes P6 is merged) |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2026-12-24, at Devguru's request; brought up to date 2026-12-27 |
| **Signed by** | _blank until signed — see §5_ |

**Before this can be signed:** decide what to do about the quality bar in §2, which was **not met** (two of
three complete runs failed on the same item), and fill the rest of §2 and §3 from the CI run on `master`.
The pull request that completes P6 is merged (#345, `5392f9a`).

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P6, split at its semicolons:

> **Exit:** answers are cited and permission-filtered; every candidate is editable/reviewable;
> confidential multi-hop graph content has regression coverage; no candidate auto-commits.

The verdict column is the assembler's reading, for the signer to check.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1a | "answers are cited" | positive | `assistant-rail.test.tsx` "cites the returned facts, and numbers each source as the answer does"; `test_prompt_boundary.py::test_render_keeps_citation_numbers_on_passages`; with nothing retrieved the route returns a fixed "no answer" (`meridian/api/ask.py`) | met, see §4 on the model's own wording |
| 1b | "… and permission-filtered" | negative | `test_ask_rbac_integration.py::test_a_confidential_link_reaches_neither_the_reader_nor_the_model` checks the raw reply and every prompt; `test_engine_evidence.py::test_only_hidden_sources_among_the_best_matches_are_counted`; `test_graph_tenant_isolation.py`; `test_ask_live.py` for the answer while it is written | met |
| 2 | "every candidate is editable/reviewable" | positive | `test_notes.py::test_each_kind_needs_a_person_to_settle_what_the_notes_only_hint_at`, `::test_a_rejected_suggestion_is_kept_with_who_and_why`; `notes-page.test.tsx` "records a decision in the reviewer's words", "does not preselect the side a person took…"; in a real browser, `frontend/e2e/board-cycle.e2e.ts` "a meeting being held…" | met |
| 3 | "confidential multi-hop graph content has regression coverage" | negative | Answers: `test_ask_rbac_integration.py`, two chains, one confidential at its second link and one at its first, with a cleared reader as the control. Graph page: `test_graph_rbac_integration.py::test_a_low_clearance_caller_never_receives_restricted_content` and its control | met |
| 4 | "no candidate auto-commits" | negative | `test_notes.py::test_only_approval_can_reach_the_board_record` (reads the source), `::test_notes_are_filed_with_consent_and_change_nothing_on_the_record`, `::test_the_database_refuses_an_approval_with_nobody_behind_it`, `::test_a_refused_approval_leaves_no_half_written_record`; attendance: `test_attendance.py::test_no_model_can_say_who_came` | met |

Before P6-D, criterion 3 was covered for the graph page only. The page and the answers walk the
graph with different code, and `test_p4_leak_sweep.py` skips `/api/ask` because it needs a model.
The new test replaces the model with one that repeats all it is shown.

## 2. Test run at the pin

```text
CALLOSUM_RUN_INTEGRATION=1 pytest   → — (no pin yet)
cd frontend && npx jest              → — (no pin yet)
callosum eval-mechanism              → — (not run; not in CI)
```

For reference, before P6-D: CI run
[51582952498](https://github.com/Cloverag/callosum/actions/runs/51582952498) on `2978b99`
(PR #334) passed with 1397 backend tests and 602 frontend tests.

**Suggestion quality.** Not an exit criterion, but the exit is worth little without it.
`python scripts/eval_notes.py` reads six made-up meetings with 20 known answers and a set of
traps: silence, a joke, a dropped idea, an instruction planted in the notes, and a meeting with
nothing to record. The bar was set before any run: in each of three runs, nothing suggested that
should not be, no wrong person, no reversed stance, and at least 80% of the known answers found.

| Model | Commit | Run | Found | Should not be there | Reversed stance | Wrong person | Result |
|---|---|---|---|---|---|---|---|
| gpt-oss-120b (Groq) | `c792d58` | 1, [file](../../eval/notes/runs/2026-12-26T220659-c792d58.json) | 19 / 20 | 0 | 0 | 0 | pass (1 extra suggestion) |
| gpt-oss-120b (Groq) | `604c540` | 2, [file](../../eval/notes/runs/2026-12-27T145435-604c540.json) | 19 / 20 | **1** | 0 | 0 | **fail** (2 extra suggestions) |
| gpt-oss-120b (Groq) | `604c540` | 3, [file](../../eval/notes/runs/2026-12-27T154501-604c540.json) | 19 / 20 | **1** | 0 | 0 | **fail** (3 extra suggestions) |

**The bar is not met.** Runs 2 and 3 both suggested "insurance renewal?? nobody had the papers, skip" as a
decision; the board had skipped it. Both also missed the 2 percent top-up in the same rough notes. A person
would still have had to approve the suggestion. The instructions to the model (`notes-1`) do not say that an
item put off is not a decision. Changing them makes a new version, and that needs three runs of its own.

**The change is made (`notes-2`, `ff88f45`) and not measured yet.** A seventh made-up meeting was written before
any run with it: three items put off, and one proposal whose vote comes later (23 known answers in all). The old
instructions, tried once on that meeting, suggested an item put off and missed the proposal. The first three
runs of `notes-2` do not count: the free plan's limit for a day stopped them with 5, 7 and 8 parts unread
(`eval/notes/runs/2026-12-27T1620*`, `T1621*` and `T1622*`).

A fourth run ([file](../../eval/notes/runs/2026-12-27T144948-604c540.json)) does not count: the free plan's limit
for each minute stopped it, and two parts were never read (12 / 20). The test's connector now waits.

The model is the one the product uses by default, `gpt-oss:120b`, hosted by Groq instead of Ollama. Its
free plan allows 200,000 tokens a day, so the runs are made on their own and not one after the other.

## 3. Migration drill (clean volume)

P6 adds `0033`, `0034`, `0035` and `0037` (`0036`, the word index, came between). The `Migration chain reverses` job runs up, down to base and
up again; it passed on `2978b99` (run above). At the pin: —

## 4. Not covered by this evidence

- **The model's own wording.** An answer lists its real sources, but the product does not check that each
  sentence the model writes is supported by the source it names. `scripts/eval_support.py` measures it.
- **Suggestion quality**: the bar in §2 is not met. Six invented meetings in English are a
  smoke test, not proof for real transcripts.
- **Browsers other than Chrome.** The browser test follows notes from intake to the board's record, and
  attendance and note corrections, in Chrome. A program with fixed rules answers there instead of a model.
- **Independent review.** The P6 work was reviewed only by the sessions that wrote it.
- **Everyone's own consent.** One person records it (decided 2026-12-23). Transcripts filed
  through Documents carry no consent record.
- **Live capture.** Notes are pasted or uploaded; there is no recording or live transcription.
- **Mechanism gate** (`callosum eval-mechanism`): not in CI. Run it at the pin; the engine changed since P6 opened.

## 5. Decision

Filled in by the signer only. The author of the work may not sign. #333 and #334 were opened
from Devguru's account, so **Raghav (or someone he names) signs P6**.

- **Verdict:** ACCEPTED / REFUSED
- **Gaps from §4 accepted as known:** …
- **Signed:** <name>, <date>
