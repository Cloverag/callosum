# P7 exit gate — evidence packet — DRAFT, NOT READY TO SIGN

| | |
|---|---|
| **Phase** | P7 — Decisions, minutes, and memory review |
| **Pinned master SHA** | — (set once the pull request is merged) |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2027-01-02, at Devguru's request |
| **Signed by** | _blank until signed — see §5_ |

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P7, split at its semicolons. The verdict column is the
assembler's reading, for the signer to check.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1 | "a founder can reconstruct decision/rationale/stakeholders/evidence/reversal" | positive | `GET /api/decisions/{id}/record` and the page `/decisions/[id]`. `test_decision_record.py::test_the_fields_are_recorded_corrected_and_settled`, `::test_evidence_is_the_documents_own_words_and_only_for_whoever_may_read_all_of_it`, `::test_the_record_shows_what_came_of_it_and_counts_what_it_may_not`; `decision-record.test.tsx`; in a real browser, `board-cycle.e2e.ts` "one decision, whole…" | met |
| 2 | "published minutes/decisions are immutable versions" | negative | Triggers of `0040`, tried as the app's own database role with a list of forbidden writes: `test_decision_record.py::test_the_database_itself_keeps_a_settled_decision_and_final_minutes`. A correction of final minutes is a new version and says why: `test_minutes_draft.py::test_a_correction_says_why_on_the_new_version` | met |
| 3a | "research quality … do not regress" | negative | Nothing in `src/callosum/` is changed by P7. The mechanism gate was not run | partial until the gate is run |
| 3b | "… and RBAC do not regress" | negative | Each new read is tested from both sides: evidence and commitments above the reader are counted and never named (`test_decision_record.py`), a minutes draft never holds a restricted record even for the highest clearance (`test_minutes_draft.py::test_only_what_everybody_may_read_goes_in`), rejected facts are counted when hidden (`test_facts_review.py`) | met |

## 2. Test run at the pin

```text
CALLOSUM_RUN_INTEGRATION=1 pytest   → — (no pin yet)
cd frontend && npx jest              → — (no pin yet)
callosum eval-mechanism              → — (not run; not in CI)
```

## 3. Migration drill (clean volume)

— (no pin yet; the `migration-chain` CI job runs it)

## 4. Not covered by this evidence

- A founder has not tried it. "Can reconstruct" is shown by tests, not by a person who was not at the meeting.
- Approving facts in batches (FR-DEC-04). The repository's rules forbid it, and both maintainers decide.
- `/api/ask` does not read decision records, so a question in words is answered from documents. The search box on
  Decisions does read them (FR-DEC-06).
- Owners and topics of decisions made before `0040` are empty, and show as not recorded. Who settled them comes
  from the audit trail where it knew.
- The superuser of the database can switch the triggers off.

## 5. Decision

- **Verdict:**
- **Gaps from §4 accepted as known:**
- **Signed:**
