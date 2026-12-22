# P3 exit gate — evidence packet — awaiting signature

| | |
|---|---|
| **Phase** | P3 — Authenticated API and accessible application shell |
| **Pinned master SHA** | `<fill in from CI after merge>` — nothing below has been measured at a `master` commit yet |
| **Assembled by** | Claude session (`feat/p3-quality-gates`) on 2026-12-23, for #93 |
| **Signed by** | _blank until signed — see §5_ |

P3 was frozen on 2026-08-01 with one criterion met, one partial and one not met
([freeze record](./2026-08-01-p3-freeze.md)). This packet scores the same three again after
CP-F and CP-G were built. It does not claim that the phase is accepted.

## 1. Criteria and evidence

Criterion text copied **verbatim** from `ROADMAP.md` § P3, split at its semicolons:

> **Exit:** users access only authorized workspaces; UI distinguishes draft/approved/withheld/
> failed states; primary flows pass keyboard and accessibility smoke checks.

| # | Criterion (verbatim) | Kind | Evidence | Verdict |
|---|---|---|---|---|
| 1 | "users access only authorized workspaces" | negative | `test_auth_session.py::test_a_workspace_you_are_not_a_member_of_is_rejected`, `::test_revoking_membership_blocks_the_very_next_request`, `::test_a_stale_session_cannot_bypass_authorization`; `test_identity.py::test_by_id_does_not_resolve_across_workspaces`; `test_tenant_isolation.py::test_cross_workspace_reads_are_isolated`, `::test_cross_workspace_write_is_rejected`; `test_graph_tenant_isolation.py::test_graph_search_cannot_cross_workspace`; `test_openapi_input_guard.py::test_no_endpoint_accepts_workspace_id_or_clearance` | **met**, if the gated run in §2 is green |
| 2 | "UI distinguishes draft/approved/withheld/failed states" | positive | `load-states.test.tsx`: "draft, approved, withheld and failed each look like themselves"; loading, failed and empty for nine list pages; "a second request that fails is not passed off as an answer"; "a write that fails says so, and keeps what was there"; "saving a meeting"; "dashboard". Withheld counts: `pack-builder.test.tsx`, `meeting-material.test.tsx`, `DocumentsPage.test.tsx` | **met** in jsdom |
| 3 | "primary flows pass keyboard and accessibility smoke checks" | positive | `a11y.test.tsx`: axe-core over 14 pages in the real shell, eleven of them also when everything fails and when everything is empty, ten dialogs, five panels, and the error, loading, not-found, demo and root-failure pages. `keyboard.test.tsx`: navigation, the mobile drawer, dialogs giving focus back to their opener, submitting, the calendar grid, tabs, disclosures, the review queue. `focus-visible.test.ts`, `reduced-motion.test.tsx`, `motion-contract.test.ts`, `palette-contrast.test.ts` | **partial**: faults in five files are still open (§4) |

The probes in row 1 are the ways a caller could reach another workspace: name it, keep an old
session, resolve an identity across, read or write across in either store, or supply the id.

CP-F also asked for two things that no exit criterion names:

- **Rate limits.** `POST /api/ask` allows 10 questions a minute per person: `test_ask_limit.py`.
- **Observability.** One log line per request with an id, and the id on every 5xx:
  `test_request_log.py`.

## 2. Test run at the pin

```text
CI run: <link>   SHA: <sha>
CALLOSUM_RUN_INTEGRATION=1 pytest (gated)  → <passed> / <failed> / <skipped>
cd frontend && npx jest                    → <passed> / <failed>
npm run build                              → <result>
callosum eval-mechanism                    → — (not run; not in CI)
```

To be filled in from the CI run on `master`. The author ran only the ungated backend tests and the
frontend suite, on Windows, and those counts are not quoted here because they are not evidence at
a pin.

## 3. Migration drill (clean volume)

This work added **no migrations**; the head is `0031_membership_request`.

```text
Migration chain job: <link>   → <result>
```

## 4. Not covered by this evidence

- **Any person using a screen reader, or a keyboard, or anything else.** No assistive technology
  and no human tester was used. axe finds a minority of accessibility problems; it cannot judge
  whether a name is a good one or an order makes sense. "Designed to WCAG 2.2 AA, checked
  automatically, not audited" is the most that may be said.
- **Any real browser.** Everything ran in jsdom, which has no layout. Not checked: target size,
  reflow at 400% zoom, whether focus is hidden behind the header, how the focus ring looks, and
  what Tab does in practice. Key presses on native buttons are assumed to work as browsers define.
- **Colour contrast beyond the tokens.** `palette-contrast.test.ts` checks token pairs, not the
  pairs a page ends up rendering.
- **The knowledge-graph canvas and its evidence panel** on `/memory`. Jest cannot load the graph
  library, so both are stubbed in the axe run.
- **Known faults in five files** that this work did not own:
  - `memory/provenance-timeline.tsx` puts a focusable `role="button"` inside a `<button>`.
  - `AssistantRail.tsx` skips a heading level, and its question box shows focus by border colour alone.
  - `memory/knowledge-graph.tsx` glides for 200 ms when it reframes, whatever the reader's motion setting.
  - `demo/page.tsx` nests a second `<main>` inside the shell's.
  - `session-gate.tsx` writes "That did not work" in white on a white card when a demo sign-in
    fails, and does not announce it.
- **The assistant and the graph** read local snapshots (#100), so their failed states cannot occur
  yet and are not tested.
- **Client addresses on the live host.** The rate limit relies on what Vercel and Cloudflare
  document about `X-Forwarded-For`. No request to the deployed API was inspected.
- **Load.** The limiter is one process and one dictionary. It has not been run with two workers.
- **The log line in production.** It is tested in process; nobody has read it from the running
  container, and nothing collects or alerts on it.
- **Independent review.** The session that wrote this work also assembled this packet.

## 5. Decision

Filled in by the signer only. The author of the work may not sign.

- **Verdict:** ACCEPTED / REFUSED
- **Gaps from §4 accepted as known:** …
- **Signed:** <name>, <date>
