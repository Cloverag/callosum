# P5 exit gate — evidence packet — ACCEPTED 2026-12-23

| | |
|---|---|
| **Phase** | P5 — Meeting, agenda, and board-pack lifecycle |
| **Pinned master SHA** | `30d583f` — every figure below is measured at this commit |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2026-12-22, at Devguru's request |
| **Signed by** | Devguru for criteria 1 and 3 (2026-12-22); Raghav for criterion 2, by phone, passed on by Devguru (2026-12-23) — see §5 |

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P5, split at its semicolons:

> **Exit:** a meeting reaches a versioned published pack; review identifies missing/stale material and unresolved commitments; publishes and sends are auditable confirmations.

| # | Criterion (verbatim) | Kind | Evidence at the pin | Verdict |
|---|---|---|---|---|
| 1 | "a meeting reaches a versioned published pack" | positive | `test_board_packs.py::test_publish_board_pack_locks_mutations`, `::test_supersede_published_pack`; `test_packs_write_api.py::test_creates_a_draft_pack`, `::test_a_published_pack_refuses_new_items`, `::test_a_published_pack_refuses_edits`; pack builder UI with publish confirmation (P5-B, #229) | **met** |
| 1n | (same, negative) publishing does not widen access | negative | `test_packs_write_api.py::test_publishing_does_not_widen_what_the_publisher_sees`, `::test_a_reorder_from_a_filtered_view_is_refused`; `test_board_packs.py::test_pack_item_positions_leave_no_hole_where_an_item_was_withheld` | **met** |
| 2 | "review identifies missing/stale material and unresolved commitments" | positive | `GET /api/meetings/{id}/pack-review` and the pack builder's "Before you publish" section (P5-C, #289). `test_pack_review.py::test_an_item_with_a_readable_successor_is_stale`, `::test_a_current_item_is_not_stale`, `::test_assigned_material_missing_from_the_pack_is_listed_and_all_hidden_is_counted`, `::test_a_replaced_document_is_not_reported_missing`, `::test_agenda_items_without_a_visible_document`, `::test_open_commitments_are_listed_with_owner_and_overdue_flag`; 10 Jest tests in `pack-builder.test.tsx` | **met** |
| 2n | (same, negative) the review never names or reveals what the reader may not see | negative | `test_pack_review.py::test_a_hidden_successor_is_counted_never_named`, `::test_a_hidden_replacement_in_the_pack_is_not_revealed` (both assert on the raw response body), `::test_the_review_writes_nothing`; `test_withheld_discipline.py` covers `meridian.prep.pack_review`; `test_prep_api_authorization.py` covers revoked and missing membership | **met** |
| 3a | "publishes … are auditable confirmations" | positive | `test_packs_agenda_audit.py::test_create_update_publish_are_audited_with_the_actor`, `::test_prep_publish_records_exactly_one_event_and_packs_publish_exactly_one`; `test_prep_publish_once.py::test_publishing_twice_records_one_event_and_keeps_the_first_timestamp`; publish requires an explicit confirmation dialog (P5-B) | **met** |
| 3n | (same, negative) a refused write records nothing | negative | `test_packs_agenda_audit.py::test_a_refused_pack_write_records_nothing`, `::test_a_refused_agenda_write_records_nothing`; `test_prep_publish_once.py::test_publishing_with_no_pack_still_refuses_and_records_nothing`; static guard `test_packs_agenda_audit_static.py::test_no_domain_mutator_can_skip_the_audit` | **met** |
| 3b | "… and sends are auditable confirmations" | — | Nothing is sent: no email or calendar adapter exists. **Recorded exception** (#226, maintainer decision 2026-10-08): P5 covers publishing; sends are deferred, and no delivery may be recorded that did not happen (`rules.md` §2) | **exception** |

Negative probes were chosen to match the two ways this phase could fail closed incorrectly:
material escaping a clearance filter (1n and 2n), and a refused write leaving an
audit row (3n).

## 2. Test run at the pin

CI run [51046845208](https://github.com/Cloverag/callosum/actions/runs/51046845208) on `30d583f`:

```text
CALLOSUM_RUN_INTEGRATION=1 pytest (gated, Postgres 16 + Neo4j)  → 1160 passed / 0 failed / 5 llm-deselected
cd frontend && npx jest                                          → 367 passed / 0 failed (29 suites)
callosum eval-mechanism                                          → — (not run; not in CI)
```

CodeQL run [51046845148](https://github.com/Cloverag/callosum/actions/runs/51046845148) on `30d583f`:
passed. Its first attempt failed because code scanning was off while the repository was
private; it was re-run once the repository was public again. One alert that predates P5 is open.

## 3. Migration drill (clean volume)

P5 added **no migrations**. The head is `0031_membership_request`, from #231 (P4 follow-up).
The `Migration chain reverses (full, down to base and back)` job in CI run 51046845208
passed at the pin: `alembic upgrade head` → `downgrade base` → `upgrade head`.

## 4. Not covered by this evidence

- **Independent review of P5-C and P5-E.** #289 and #292 were reviewed only by the session that
  wrote them. That review found four bugs in #289, fixed in `5b23aee` before the merge, which
  is a reason for a second reader and not a substitute for one.
- **Any browser.** The pack builder, the publish confirmation and the "Before you publish"
  section are covered by Jest in jsdom only. Nobody has checked them in a real browser.
- **Sends.** No email or calendar delivery exists, so there is nothing to audit (exception 3b).
- **Reads.** The product records publishes but not who read a published pack, so "the board
  received the pre-read" is not evidenced by anything here.
- **Attendance and objectives (P5-E).** Not modelled. Devguru chose option A on 2026-12-22:
  the misleading `attendee_count` is renamed (#292), and both are a recorded exception
  outside the exit criteria.
- **Linking a pack item to an agenda item.** The API reports agenda items without a document,
  but the pack builder cannot create that link, so the UI does not show the list.
- **Mechanism gate** (`callosum eval-mechanism`): not run. P5 did not touch `src/callosum/`.
- **Concurrency** beyond the existing row-lock tests (`test_prep_publish_once.py`): no load
  test, and no parallel publish with more than two callers.
- **Stale material more than one revision back:** the review names a pack item's *direct*
  successor. If that successor is itself superseded, it points at an intermediate version.

## 5. Decision

Filled in by the signer only. The author of the work may not sign.

**Who signs what.** Either maintainer may sign, but never for their own work
(`rules.md` §4), and P5 contains work by both, by the account each PR was opened from:

| Opened from | PRs | Covers |
|---|---|---|
| Raghav (`Cloverag`) | #227, #228, #229, #230 | P5-A, P5-B, P5-D: criteria 1 and 3 |
| Devguru (`Devguru-codes`) | #289, #292 | P5-C, P5-E: criterion 2 |

#305 left this case open, so each maintainer signs for the other's rows.

- **Verdict: ACCEPTED.** With P3 accepted the same day, the product track moves from 4 / 13 to
  **6 / 13** (P0 to P5).
- **Gaps from §4:** they stay as listed. The approval was for closing the phase; whether each gap was
  discussed on the call is not recorded.
- **Signed for criterion 2 (P5-C, P5-E):** Raghav, 2026-12-23. How it was given: Raghav told Devguru by phone that the gate
  may be closed, and Devguru passed that on in chat on 2026-12-23. A Claude session recorded it. No
  written word from Raghav exists yet, so a comment from him on the pull request that adds this line
  would complete the record.
- **Signed for criteria 1 and 3 (P5-A, P5-B, P5-D):** Devguru, 2026-12-22, in chat: "I sign the gate
  packet - i am co-maintainer now". Recorded by a Claude session.

**Since the pin.** On 2026-12-22 the pack builder, the "Before you publish" section and the publish
confirmation were run in real Chrome at `7c0e36e` while the README demo was recorded (#325). That was
one scripted path as a founder, watched on video. It narrows the "Any browser" gap in §4 and does not
close it.

**Checked again on 2026-12-23 at `4beb403`:** every test named in §1 still exists, and
[the CI run](https://github.com/Cloverag/callosum/actions/runs/51267860620) passed with 1290 backend
tests, none skipped, and 548 frontend tests.
