# P5 exit gate — evidence packet — DRAFT, not ready to sign

> **Draft.** Criterion 2 is not met at this pin, because its code is in #289, unmerged. The
> packet is assembled now so that, once the maintainer decides on #226, it only needs a
> re-pin. **To finish it:** merge #289 (and #292 if option A is chosen), re-pin to the
> resulting master SHA, re-cite that SHA's CI run in §2–§3, and rename the file without
> `-DRAFT`.

| | |
|---|---|
| **Phase** | P5 — Meeting, agenda, and board-pack lifecycle |
| **Pinned master SHA** | `b1b64bf` — every figure below is measured at this commit |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2026-12-12, at Devguru's request |
| **Signed by** | _blank until signed — see §5_ |

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P5, split at its semicolons:

> **Exit:** a meeting reaches a versioned published pack; review identifies missing/stale material and unresolved commitments; publishes and sends are auditable confirmations.

| # | Criterion (verbatim) | Kind | Evidence at the pin | Verdict |
|---|---|---|---|---|
| 1 | "a meeting reaches a versioned published pack" | positive | `test_board_packs.py::test_publish_board_pack_locks_mutations`, `::test_supersede_published_pack`; `test_packs_write_api.py::test_creates_a_draft_pack`, `::test_a_published_pack_refuses_new_items`, `::test_a_published_pack_refuses_edits`; pack builder UI with publish confirmation (P5-B, #229) | **met** |
| 1n | (same, negative) publishing does not widen access | negative | `test_packs_write_api.py::test_publishing_does_not_widen_what_the_publisher_sees`, `::test_a_reorder_from_a_filtered_view_is_refused`; `test_board_packs.py::test_pack_item_positions_leave_no_hole_where_an_item_was_withheld` | **met** |
| 2 | "review identifies missing/stale material and unresolved commitments" | positive + negative | **Not on master.** PR #289: `GET /api/meetings/{id}/pack-review` and the pack builder's "Before you publish" section. `tests/test_pack_review.py` (9 gated tests: stale with a readable successor, hidden successor counted and absent from the raw body, assigned-missing listed with every hidden assigned document counted, agenda items without a visible document, open commitments with the overdue flag, the review writes nothing); `test_withheld_discipline.py` covers `meridian.prep.pack_review`; 7 Jest tests in `pack-builder.test.tsx`. CI green on #289's head | **not met at this pin** — met once #289 merges, which waits on the maintainer approving the #226 definitions |
| 3a | "publishes … are auditable confirmations" | positive | `test_packs_agenda_audit.py::test_create_update_publish_are_audited_with_the_actor`, `::test_prep_publish_records_exactly_one_event_and_packs_publish_exactly_one`; `test_prep_publish_once.py::test_publishing_twice_records_one_event_and_keeps_the_first_timestamp`; publish requires an explicit confirmation dialog (P5-B) | **met** |
| 3n | (same, negative) a refused write records nothing | negative | `test_packs_agenda_audit.py::test_a_refused_pack_write_records_nothing`, `::test_a_refused_agenda_write_records_nothing`; `test_prep_publish_once.py::test_publishing_with_no_pack_still_refuses_and_records_nothing`; static guard `test_packs_agenda_audit_static.py::test_no_domain_mutator_can_skip_the_audit` | **met** |
| 3b | "… and sends are auditable confirmations" | — | Nothing is sent: no email or calendar adapter exists. **Recorded exception** (#226, maintainer decision 2026-10-08): P5 covers publishing; sends are deferred, and no delivery may be recorded that did not happen (`rules.md` §2) | **exception** |

Negative probes were chosen to match the two ways this phase could fail closed incorrectly:
material escaping a clearance filter (1n, and 2 in #289), and a refused write leaving an
audit row (3n).

## 2. Test run at the pin

CI run [48891747715](https://github.com/Cloverag/callosum/actions/runs/48891747715) on `b1b64bf`:

```text
CALLOSUM_RUN_INTEGRATION=1 pytest (gated, Postgres 16 + Neo4j)  → 1145 passed / 0 failed / 5 llm-deselected
cd frontend && npx jest                                          → 357 passed / 0 failed (29 suites)
callosum eval-mechanism                                          → — (not run for this draft; not in CI)
```

## 3. Migration drill (clean volume)

P5 added **no migrations**. The head is `0031_membership_request`, from #231 (P4 follow-up).
The `Migration chain reverses (full, down to base and back)` job in CI run 48891747715
passed at the pin: `alembic upgrade head` → `downgrade base` → `upgrade head`.

## 4. Not covered by this evidence

- **Criterion 2 at the pin.** #289's tests have run only on its own branch, not on master.
- **Any browser.** The pack builder, the publish confirmation and the "Before you publish"
  section are covered by Jest in jsdom only; none was checked in a real browser at this pin.
- **Sends.** No email or calendar delivery exists, so there is nothing to audit (exception 3b).
- **Reads.** The product records publishes but not who read a published pack, so "the board
  received the pre-read" is not evidenced by anything here.
- **Attendance and objectives (P5-E).** Not modelled. Option A (#292) renames the misleading
  `attendee_count` and records them as outside the exit criteria. Option B would build them.
  The maintainer's choice is pending on #226.
- **Mechanism gate** (`callosum eval-mechanism`): not run for this draft. P5 did not touch
  `src/callosum/`.
- **Concurrency** beyond the existing row-lock tests (`test_prep_publish_once.py`): no load
  or parallel-publish test at more than two callers.
- **Stale material more than one revision back:** the review names a pack item's *direct*
  successor. If that successor is itself superseded, the UI points at an intermediate
  version (noted in the #289 audit).

## 5. Decision

Filled in by the signer only. The author of the work may not sign.

- **Verdict:** ACCEPTED / REFUSED
- **Gaps from §4 accepted as known:** …
- **Signed:** <name>, <date>
