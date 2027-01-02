# P8 exit gate — evidence packet — DRAFT, NOT READY TO SIGN

| | |
|---|---|
| **Phase** | P8 — Resolution policy and decision-to-execution bridge |
| **Pinned master SHA** | — (set once the pull request is merged) |
| **Assembled by** | Claude session (`docs-frontend-simplify-90cf90`) on 2027-01-02, at Devguru's request |
| **Signed by** | _blank until signed — see §5_ |

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P8, split at its semicolons. The verdict column is the
assembler's reading, for the signer to check.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1 | "execution-required decisions have commitments or a recorded exception" | positive | The product lists every passed decision with neither, and takes one or the other. It does not force it: a decision can stay on that list. `test_work_for_decisions.py::test_a_passed_decision_without_work_is_listed_until_it_has_some_or_a_reason`, `::test_hidden_work_is_never_reported_as_no_work`; `work-for-decisions.test.tsx` | met as a visible list, not as a lock |
| 2a | "external delivery is confirmed" | negative | Nothing is stored or sent unless the words sent back are the words the server would build now: `test_delivery.py::test_the_words_must_match`. Asked again at the time of sending: `::test_checked_again_before_sending` | met |
| 2b | "… idempotent" | negative | One key for every try, one worker at a time, one live task per commitment: `::test_timeout_then_success_is_one_task_under_one_key`, `::test_two_workers_send_once`, `::test_the_worker_finds_due_rows_and_a_crash_sends_the_task_again`. An e-mail has no such key, so a doubtful one waits for a person: `::test_a_crash_during_an_email_is_unclear_until_a_person_says` | met, if the other system honours the key |
| 2c | "… observable" | positive | Each send has a state, its tries, its last error and its link on the commitment, and an audit event without its words: `::test_failures_run_out_and_a_person_retries_once`; `deliveries.test.tsx`; in a real browser, `board-cycle.e2e.ts` "a passed decision gets its work…" | met |
| 3 | "informal actions, commitments, and resolutions remain distinct" | positive | Separate tables and pages; the decision page names each kind; an external task says "Task in …". `docs/resolution-policy.md` says what each one is | met |

Policy work (FR-EXEC-06): `docs/resolution-policy.md` is **proposed**. Both maintainers accept it or change it.

## 2. Test run at the pin

```text
CALLOSUM_RUN_INTEGRATION=1 pytest   → — (no pin yet)
cd frontend && npx jest              → — (no pin yet)
callosum eval-mechanism              → — (not run; not in CI)
```

## 3. Migration drill (clean volume)

— (no pin yet; the `migration-chain` CI job runs it)

## 4. Not covered by this evidence

- No real mail server and no real task system was used. The tests use a stand-in for the mail server and a small web
  server on the same machine. A real mail server and a real task system, both on one laptop, were tried afterwards in
  P8.5 (ROADMAP, rows 43 to 46); no hosted one has been.
- Reminders are never sent by themselves. FR-EXEC-04 says "according to configured policy"; here the policy is how many
  days ahead work is listed on its owner's dashboard. An e-mail goes only when a person sends it.
- An owner who cannot sign in sees no dashboard, and hears of their work only if somebody sends a reminder.
- One task system per installation, for one company. A second company needs its own installation or more work.
- Whether a task was finished in the other system does not come back to Meridian.
- A task that got no good answer is marked unclear: it may have been made over there, and only a person can tell.

## 5. Decision

- **Verdict:**
- **Gaps from §4 accepted as known:**
- **Signed:**
