@AGENTS.md

# Claude-specific notes

`AGENTS.md` (imported above) is the architecture and invariants guide. This file holds only what
a Claude session needs on top of it. Read in this order: `COORDINATION.md` (lanes, ledger), `rules.md`
(the short enforceable rules), `ROADMAP.md` / `phase.md` (status). When this file disagrees with
one of them, they win. Fix this file.

## Where the project is (2027-01-02)

- Research track: closed, frozen at `eval-baseline-v3`. `src/callosum/` is frozen (`rules.md` §1).
- Product track: **6 / 13** phases accepted (P0 to P5). P3 and P5 were accepted on 2026-12-23
  (packets in `docs/reviews/`). P6 is built (#333 to #337, attendance and note corrections in `0037`) and **not accepted**: two of
  three quality runs failed on one item (`scripts/eval_notes.py`, `eval/notes/runs/`, packet §2), and a maintainer who did not build it signs.
- P6.5, ready for a first founder, sits between P6 and P7 and is not a counted phase. File upload, the
  company and personal profiles and the default privacy level are built (`0038`), and so are invitations
  (`0039`, ADR-021). Usage numbers wait for both maintainers (`docs/proposals/2026-12-27-p6-5-invitations-and-usage-numbers.md`).
- P7 (#350), P8 (#351) and P8.5 (#352) were merged on 2027-01-02 at Devguru's direction. Merging is not accepting: P7 (`0040`:
  decision fields, evidence, database locks) is **not accepted**, and a maintainer who did not build it signs. So is P8 (`0041`: work or a recorded
  exception, confirmed sends in `meridian/delivery.py`, off by default). Issues found while building P7 and
  P8, by five deep audits, by four AI testers in a browser (rows 95 to 113), and by trying it with a real mail server, task system, login provider and model, are in ROADMAP P8.5 (`0042`: the application cannot delete the record; `0043`: words for
  the decision search; `0044`: a position belongs to a person). Decided by Devguru on 2027-01-02: a person may approve
  several ticked facts, a director reports on their own work, and a founder or an admin may close a document further,
  never open it (`0045`). A name that waits under two types is asked about while approving
  (`docs/proposals/2027-01-02-closing-a-document-and-shared-names.md`). Open there for both maintainers: 41, 49, 52, 61, 62, 65 and 66.
- The frontend was redesigned in #339 ("the pen and the highlighter", `frontend/DESIGN.md`). README
  clips and screenshots, and the public demo, still show the old look.
- Decided by Devguru, 2026-12-26: a commitment always belongs to a decision; a document's text
  opens to whoever is cleared for all of it (ADR-020).
- A public demo exists: `callosum-demo.vercel.app/demo`. There is no pilot yet; the pilot is P12.
  A concierge pilot on the P5 flow is proposed (`docs/reviews/2026-12-11-founder-review.md`,
  kit in `docs/pilot/interview-kit.md`). The product records publishes but not reads.
- Raghav and Devguru are equal co-maintainers (`rules.md` §5, #305). Decisions 1 and 2 in
  `docs/reviews/2026-12-11-maintainer-decisions.md` were made by Devguru on 2026-12-22 (#226).

## Known drift (do not "fix" without the measurement)

- README and `phase.md` pin their figures to `ff1ea9f` (CI run 53298145451). Re-pin only from a
  CI run on `master`, never from a Windows run; `tests/test_readme_pin.py` checks the derivable
  figures against the pin. The ungated collection count was not re-measured at this pin.
- `COORDINATION.md` lane tables are dated 2026-10-09; most PRs listed there have merged. Its
  backend-ownership conflict with `rules.md` §5 is still for the maintainer to settle.

## Working rules that bite Claude sessions here

- One `gh` credential is shared: open every PR body with `Agent: Claude`. Don't merge on your own
  judgment. When a human contributor explicitly directs a merge, do it, and leave a PR comment
  saying who directed it and what was and wasn't checked (as on #286, #288, #290).
- Frontend lint runs in CI (#290). Run `cd frontend && npx eslint .` before pushing UI changes.
- A fix to a screen can make a step of `frontend/e2e/` out of date. Run that browser test before pushing UI changes, not only Jest.
- Derive the next migration slot with `ls meridian/migrations/versions/` plus open PRs. Never take
  it from a doc.
- Long or heavy commands (dev server, full build, eval, migrations): give the owner a one-line
  command instead of running it yourself (`rules.md` §7).
- Frontend: Next 16, React 19, Tailwind v4. Read `frontend/AGENTS.md` (the Next docs live in
  `node_modules/next/dist/docs/`) and `frontend/DESIGN.md` before touching UI. Use semantic tokens
  only. Violet means Institutional Memory and nothing else.
- Every figure must be traceable to a run at a named SHA. If it wasn't measured, write `—`.
