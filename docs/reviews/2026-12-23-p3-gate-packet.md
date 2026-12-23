# P3 exit gate — evidence packet — ACCEPTED 2026-12-23

| | |
|---|---|
| **Phase** | P3 — Authenticated API and accessible application shell |
| **Pinned master SHA** | `4beb403` — the test results below are from CI at this commit |
| **Assembled by** | Claude session (`feat/p3-quality-gates`) on 2026-12-23, for #93 |
| **Signed by** | Raghav, by phone, passed on by Devguru, 2026-12-23 — see §5 |

P3 was frozen on 2026-08-01 with one criterion met, one partial and one not met
([freeze record](./2026-08-01-p3-freeze.md)). This packet scores the same three again after
CP-F and CP-G were built.

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P3, split at its semicolons:

> **Exit:** users access only authorized workspaces; UI distinguishes draft/approved/withheld/
> failed states; primary flows pass keyboard and accessibility smoke checks.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1 | "users access only authorized workspaces" | negative | `test_auth_session.py::test_a_workspace_you_are_not_a_member_of_is_rejected`, `::test_revoking_membership_blocks_the_very_next_request`, `::test_a_stale_session_cannot_bypass_authorization`; `test_identity.py::test_by_id_does_not_resolve_across_workspaces`; `test_tenant_isolation.py::test_cross_workspace_reads_are_isolated`, `::test_cross_workspace_write_is_rejected`; `test_graph_tenant_isolation.py::test_graph_search_cannot_cross_workspace`; `test_openapi_input_guard.py::test_no_endpoint_accepts_workspace_id_or_clearance` | **met** |
| 2 | "UI distinguishes draft/approved/withheld/failed states" | positive | `load-states.test.tsx`: "draft, approved, withheld and failed each look like themselves"; loading, failed and empty for nine list pages; "a second request that fails is not passed off as an answer"; "a write that fails says so, and keeps what was there"; "saving a meeting"; "dashboard". Withheld counts: `pack-builder.test.tsx`, `meeting-material.test.tsx`, `DocumentsPage.test.tsx` | **met** in jsdom |
| 3 | "primary flows pass keyboard and accessibility smoke checks" | positive | `a11y.test.tsx`: axe-core over 14 pages in the real shell, eleven of them also when everything fails and when everything is empty, ten dialogs, five panels, and the error, loading, not-found, demo and root-failure pages. `keyboard.test.tsx`: navigation, the mobile drawer, dialogs giving focus back to their opener, submitting, the calendar grid, tabs, disclosures, the review queue. `focus-visible.test.ts`, `reduced-motion.test.tsx`, `motion-contract.test.ts`, `palette-contrast.test.ts` | **met** for the automated checks named here. No person has tested it (§4) |

The probes in row 1 are the ways a caller could reach another workspace: name it, keep an old
session, resolve an identity across, read or write across in either store, or supply the id.

CP-F also asked for two things that no exit criterion names:

- **Rate limits.** `POST /api/ask` allows 10 questions a minute per person: `test_ask_limit.py`.
- **Observability.** One log line per request with an id, and the id on every 5xx:
  `test_request_log.py`.

## 2. Test run at the pin

```text
CI run: 51267860620   SHA: 4beb403
CALLOSUM_RUN_INTEGRATION=1 pytest (gated)  → 1290 passed / 0 failed / 0 skipped (5 llm-deselected)
cd frontend && npx jest                    → 548 passed / 0 failed (39 suites)
npm run build                              → ok
callosum eval-mechanism                    → — (not run; not in CI)
```

[The run](https://github.com/Cloverag/callosum/actions/runs/51267860620). Every test file and backend test named in §1 was
checked to exist at the pin.

## 3. Migration drill (clean volume)

CP-F and CP-G added **no migrations**. The head at the pin is `0032_agenda_item_source`, from #329.

```text
Migration chain job, CI run 51267860620  → upgrade head ok, downgrade base ok, upgrade head ok
```

## 4. Not covered by this evidence

- **Any person using a screen reader, or a keyboard, or anything else.** No assistive technology
  and no human tester was used. axe finds a minority of accessibility problems; it cannot judge
  whether a name is a good one or an order makes sense. "Designed to WCAG 2.2 AA, checked
  automatically, not audited" is the most that may be said.
- **Most real browsers.** One scripted pass ran in Chrome on a GitHub machine, on the merged
  branch: 15 pages in light and dark, axe with colour contrast on, two dialogs, and 40 presses of
  Tab on the dashboard. It found small grey labels at 4.28:1 in dark and 4.48:1 in light, which
  are fixed and now held at 4.5:1 by `palette-contrast.test.ts`. Not checked: Safari, Firefox, a
  phone, or reflow at 400% zoom.
- **The knowledge-graph canvas in Jest.** Jest cannot load the graph library, so the canvas and
  its evidence panel are stubbed there. Chrome drew the canvas; its evidence panel was not opened.
- **Client addresses on the live host.** The rate limit relies on what Vercel and Cloudflare
  document about `X-Forwarded-For`. No request to the deployed API was inspected.
- **Load.** The limiter is one process and one dictionary. It has not been run with two workers.
- **The log line in production.** It is tested in process; nobody has read it from the running
  container, and nothing collects or alerts on it.
- **Independent review.** The session that wrote this work also assembled this packet.

## 5. Decision

Filled in by the signer only. The author of the work may not sign.

**Why Raghav signs.** Criteria 2 and 3 rest on #331, which Devguru opened, and `rules.md` §4 bars
signing for your own work. Criterion 1 is mainly Raghav's CP-A, with later changes by Devguru to
`auth.py`, `deps.py` and `session.py`.

- **Verdict: ACCEPTED.** P3 is accepted at `4beb403`.
- **Gaps from §4:** they stay as listed. The approval was for closing the phase; whether each gap was
  discussed on the call is not recorded.
- **Signed:** Raghav, 2026-12-23. How it was given: Raghav told Devguru by phone that the gate
  may be closed, and Devguru passed that on in chat on 2026-12-23. A Claude session recorded it. No
  written word from Raghav exists yet, so a comment from him on the pull request that adds this line
  would complete the record.
