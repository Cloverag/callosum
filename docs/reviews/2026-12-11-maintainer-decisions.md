# Decisions waiting on the maintainer (2026-12-11)

Every remaining step of P5, and the start of the pilot, waits on a decision that only the
maintainer can make (`rules.md` §5: only the owner's own words count). This page puts them
in one place, each with a recommendation and a one-line reply. Measured on master `7306cd5`.

Reply on #226 with the line under each item, or amend it.

## 1. Approve the P5-C definitions, then merge #289

The definitions were proposed and reviewed on #226 (2026-10-07). PR #289 implements them,
with CI 6/6 green, and adds a "Before you publish" section to the pack builder.

- **(A) Hidden successors: count.** Recommended, as the reviewer also recommended. One
  change since the proposal: an audit found that counting only hidden assigned documents
  *not in the pack* revealed which hidden document had been added to the pack. The count now
  covers every hidden assigned document, the same figure the material list shows, which is
  what #226 said in the first place.
- **(B) Open commitments: workspace-wide.** Recommended.

> Reply: `approve P5-C, A count, B workspace`

## 2. Pick the P5-E option

Measured on #226: neither attendance nor objectives is modelled. Readiness exposes an
`attendee_count` field that actually counts every active board member in the workspace.

- **Option A (recommended):** rename `attendee_count` to `active_board_member_count`, so the
  name matches what it counts, and record attendance and objectives as a P5 work item outside
  the exit criteria. The verbatim exit criteria do not mention them. One small PR.
- **Option B:** build them. A `meeting.objectives` column, a `meeting_attendee` table (tenant
  foreign key, RLS, audited invite and remove) and UI. About one more Full-lane checkpoint.

> Reply: `P5-E option A` or `P5-E option B`

With 1 and 2 decided, the P5 gate packet (`docs/reviews/GATE_TEMPLATE.md`) can be assembled
for your signature.

## 3. Note three frontend merges made without your OK

On 2026-12-11, on Devguru's explicit instruction as a human reviewer who did not write them,
these were merged. Each has a comment saying so. `rules.md` §5 makes frontend yours, so here
they are in one list in case you want any reverted:

| PR | What | Checked | Not checked |
|---|---|---|---|
| #288 | Sidebar grouped into four sections; dashboard analytics behind a disclosure; `AGENTS.md`/`CLAUDE.md` corrections | CI 6/6, Jest, tsc | Browser |
| #290 | Lint restored under TypeScript 7 (TS 6 alias for ESLint only) and added to CI | CI 6/6 incl. the new lint step | — |
| #286 | React Flow 13: `fitView` padding `"16%"`, `forceColorMode="light"` | CI 6/6, lint, tsc, Jest | `/memory` in a browser, light and dark OS modes |

Also merged, all Dependabot: #271 (framer-motion 15, changelog checked against our usage)
and seven patch or minimum-version bumps (#279, #280, #281, #282, #284, #285, #287).

> Reply: `keep` or `revert #<n>`

## 4. Hold #283 (ESLint 10)

Lint passes under ESLint 10. But three plugins bundled with `eslint-config-next` (react,
import, jsx-a11y) don't declare ESLint 10 support, and two still call functions ESLint 10
removed. Recommend leaving it open until `eslint-config-next` supports 10.

> Reply: `hold #283`

## 5. Approve the concierge pilot

From `docs/reviews/2026-12-11-founder-review.md`. Run the existing P5 flow with 3–5 founders
for one real board cycle before building P6. The interview kit is `docs/pilot/interview-kit.md`.

- **Bar (set before it starts):** at least 3 of 5 founders publish their next pre-read in
  Meridian, and at least half their directors read it there.
- **Box:** one board cycle (about 6 weeks), on the demo stack that is already hosted.
- **A measurement gap to accept or close:** the product records publishes but **not reads**.
  The audit trail covers writes only. For the pilot, "read it there" comes from asking each
  director in the post-meeting interview. Recording reads in the product would be a new
  feature. Recommendation: accept self-report for the pilot, and don't build read tracking
  until the pilot says it matters.
- **Owner:** needs a name. Recruiting and interviews are founder work, not agent work.

> Reply: `pilot approved, owner <name>`, or amend the bar

## 6. Still open from October

`COORDINATION.md` and `rules.md` §5 still disagree about who owns backend (flagged
2026-10-09). That decision is yours, and it is outside P5.
