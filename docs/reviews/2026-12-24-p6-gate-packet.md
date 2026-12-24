# P6 exit gate — evidence packet — DRAFT, NOT READY TO SIGN

| | |
|---|---|
| **Phase** | P6 — Live meeting context and controlled capture |
| **Pinned master SHA** | — (set once P6-B, P6-C and P6-D are merged) |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2026-12-24, at Devguru's request |
| **Signed by** | _blank until signed — see §5_ |

**Before this can be signed:** merge P6-B and P6-C (PR #334) and P6-D, run
`scripts/eval_notes.py` against the normal model, fill §2 and §3 from the CI run on `master`.

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P6, split at its semicolons:

> **Exit:** answers are cited and permission-filtered; every candidate is editable/reviewable;
> confidential multi-hop graph content has regression coverage; no candidate auto-commits.

The verdict column is the assembler's reading, for the signer to check.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1a | "answers are cited" | positive | `assistant-rail.test.tsx` "cites the returned facts, and numbers each source as the answer does"; `test_prompt_boundary.py::test_render_keeps_citation_numbers_on_passages`; with nothing retrieved the route returns a fixed "no answer" (`meridian/api/ask.py`) | met, see §4 on the model's own wording |
| 1b | "… and permission-filtered" | negative | `test_ask_rbac_integration.py::test_a_confidential_link_reaches_neither_the_reader_nor_the_model` checks the raw reply and every prompt; `test_engine_evidence.py::test_only_hidden_sources_among_the_best_matches_are_counted`; `test_graph_tenant_isolation.py` | pending the first CI run of the new test |
| 2 | "every candidate is editable/reviewable" | positive | `test_notes.py::test_each_kind_needs_a_person_to_settle_what_the_notes_only_hint_at`, `::test_a_rejected_suggestion_is_kept_with_who_and_why`; `notes-page.test.tsx` "records a decision in the reviewer's words", "does not preselect the side a person took…" | met |
| 3 | "confidential multi-hop graph content has regression coverage" | negative | Answers: `test_ask_rbac_integration.py`, two chains, one confidential at its second link and one at its first, with a cleared reader as the control. Graph page: `test_graph_rbac_integration.py::test_a_low_clearance_caller_never_receives_restricted_content` and its control | pending the first CI run of the new test |
| 4 | "no candidate auto-commits" | negative | `test_notes.py::test_only_approval_can_reach_the_board_record` (reads the source), `::test_notes_are_filed_with_consent_and_change_nothing_on_the_record`, `::test_the_database_refuses_an_approval_with_nobody_behind_it`, `::test_a_refused_approval_leaves_no_half_written_record` | met |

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
| — | — | — | — | — | — | — | not measured |

## 3. Migration drill (clean volume)

P6 adds `0033`, `0034` and `0035`. The `Migration chain reverses` job runs up, down to base and
up again; it passed on `2978b99` (run above). At the pin: —

## 4. Not covered by this evidence

- **The model's own wording.** An answer lists its real sources, but nothing checks that each
  sentence the model writes is supported by the source it names.
- **Suggestion quality**, until the table in §2 is filled. Six invented meetings in English are a
  smoke test, not proof for real transcripts.
- **Any browser.** The notes, meeting and correction screens are covered by Jest in jsdom only.
- **Independent review.** #333 and #334 were reviewed only by the session that wrote them.
- **Reading pack documents in the meeting page (FR-LIVE-01).** It lists titles. Opening the text
  needs the maintainers to relax the rule in `meridian/documents.py`; see ROADMAP § P6.
- **Correcting attendee records and the notes themselves (FR-LIVE-04).** Not built.
- **Everyone's own consent.** One person records it (decided 2026-12-23). Transcripts filed
  through Documents carry no consent record.
- **Live capture.** Notes are pasted or uploaded; there is no recording or live transcription.
- **Mechanism gate** (`callosum eval-mechanism`): not run. P6 did not change `src/callosum/`.

## 5. Decision

Filled in by the signer only. The author of the work may not sign. #333 and #334 were opened
from Devguru's account, so **Raghav (or someone he names) signs P6**.

- **Verdict:** ACCEPTED / REFUSED
- **Gaps from §4 accepted as known:** …
- **Signed:** <name>, <date>
