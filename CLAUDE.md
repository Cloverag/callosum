@AGENTS.md

# Claude-specific notes

`AGENTS.md` (imported above) is the architecture and invariants guide. This file holds only what
a Claude session needs on top of it. Read in this order: `COORDINATION.md` (lanes, ledger), `rules.md`
(the short enforceable rules), `ROADMAP.md` / `phase.md` (status). When this file disagrees with
one of them, they win. Fix this file.

## Where the project is (2026-12-11, master `a6e55c4`)

- Research track: closed, frozen at `eval-baseline-v3`. `src/callosum/` is frozen (`rules.md` §1).
- Product track: **4 / 13** phases accepted (P0, P1, P2, P4). P3 frozen, exit not claimed.
  **P5 in flight:** P5-A, P5-B and P5-D merged. **P5-C** (stale/missing material, unresolved
  commitments) is built in PR #289 but must not merge until the maintainer approves its
  definitions on #226. **P5-E** (attendance and objectives): options A and B are posted on #226,
  awaiting the maintainer's choice. Gate not attempted.
- After 2026-11-16 every non-merge commit on master has been a dependency bump. The critical
  path is P5-C → P5-E → P5 gate packet, and both steps now wait on maintainer decisions.
- A public demo exists: `callosum-demo.vercel.app/demo`. There is no pilot yet; the pilot is P12.

## Known drift (do not "fix" without the measurement)

- README and `phase.md` pin their figures to `ea47cbc` (30 migrations, head `0030`). Master now has
  31 (head `0031_membership_request`, #231). Re-pin only from a CI run, never from a Windows run, and
  update `tests/test_readme_pin.py` in the same change.
- `COORDINATION.md` lane tables are dated 2026-10-09; most PRs listed there have merged. Its
  backend-ownership conflict with `rules.md` §5 is still for the maintainer to settle.

## Working rules that bite Claude sessions here

- One `gh` credential is shared: open every PR body with `Agent: Claude`. Never merge.
- Derive the next migration slot with `ls meridian/migrations/versions/` plus open PRs. Never take
  it from a doc.
- Long or heavy commands (dev server, full build, eval, migrations): give the owner a one-line
  command instead of running it yourself (`rules.md` §7).
- Frontend: Next 16, React 19, Tailwind v4. Read `frontend/AGENTS.md` (the Next docs live in
  `node_modules/next/dist/docs/`) and `frontend/DESIGN.md` before touching UI. Use semantic tokens
  only. Violet means Institutional Memory and nothing else.
- Every figure must be traceable to a run at a named SHA. If it wasn't measured, write `—`.
