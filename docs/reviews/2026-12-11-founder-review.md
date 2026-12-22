# Founder review: why the project feels delayed (2026-12-11)

A Founder OS `start-here` diagnosis, run on master at `a6e55c4`. It is advice for the maintainer.
It is not a roadmap change: only the owner moves a gate (`rules.md` §4).

## Where Meridian is

**Stage: between Build/MVP and Launch, with validation never closed.** A working product and a
public demo exist. The repo records no customer interviews, design partners or pilot users. The PRD
is a synthesis of desk research. Real founders first appear in **P12**, the last of 13 phases,
behind nine more phases of building.

The delay is mostly sequencing, not speed. Three signs:

1. After 2026-11-16, every non-merge commit on master has been a dependency bump.
2. P5-C has been blocked on a maintainer decision (#226), not on code.
3. P6–P11 (live capture, execution bridge, ops, integrations, production readiness) are all
   scheduled before anyone outside the team uses the product.

## The one next step

Run **`scope-mvp`** against the roadmap with one question: *what is the smallest slice a real
founder could use for their next board meeting?*

The evidence points to the P5 wedge, which already mostly exists: prepare the meeting, edit the
agenda, build and publish a permissioned pack, record decisions and minutes. Close P5 (approve the
P5-C definitions, write P5-E) and put that slice in front of 3–5 founders before starting P6.
Then run `customer-interviews` with those founders. A trimmed **P12-lite pilot** belongs next, not
last.

## Riskiest assumption

**Founders will move board preparation out of Drive, Notion, email and DocuSign into a new tool.**
Nothing in the repo tests it yet. The research track proves the memory is trustworthy. It does not
prove anyone will switch for it. If this assumption fails, P6–P11 are built for nobody.

Runner-up: board members (investors) will log in to read a pre-read rather than ask for a PDF.

## What changed in the product in this pass

The UI was simplified without changing the design system, aimed at a first-time founder:

- **Sidebar:** 13 flat links are now four lifecycle groups (Dashboard · Prepare · Record ·
  Memory), with Settings pinned at the bottom. Same tokens, same `NavItem`, same heading style.
- **Dashboard:** the three analytics panels (memory health, graph quality, growth) sit behind one
  native `<details>` disclosure. Above the fold, the page now answers "what needs me now".

Not done, and worth doing with real users in the room: merging Calendar and Meetings into one
view, and folding Resolutions into Decisions. Both change information architecture, which should
come from pilot feedback, not from guessing.

## scope-mvp: the next steps

**The one assumption, falsifiable:** a founder preparing a real board meeting will build and publish
the pre-read in Meridian instead of Drive or email, and their board will read it there.

| Feature | MoSCoW | Why |
|---|---|---|
| Prepare meeting → agenda → pack builder → publish permissioned pre-read | **Must** | This is the core flow, and it is built (P5-A, P5-B, P5-D) |
| Directors reading the published pack at their own clearance | **Must** | The other half of the assumption. Built (P4 and P5-B) |
| Pack review: stale and missing material, open commitments (P5-C) | Should | Shortens prep, but the switch happens without it |
| Attendance and objectives (P5-E) | Could | Not in the P5 exit criteria |
| Live capture, execution adapters, integrations, full production readiness (P6–P11) | **Won't, for now** | None of them tests the assumption |

**MVP type: concierge pilot.** Use the existing P5 flow with 3–5 founders for their next real
board meeting. The team does document intake by hand where needed. Nothing new gets built for it.

**The bar, set before running it (a proposal for the maintainer, not a measurement):** at least 3
of 5 founders publish their next pre-read through Meridian, and at least half their directors open
it there. **The box:** one board cycle (about 6 weeks), and the only cost is the demo stack that is
already hosted.

**Decision: no new build for the experiment.** In order:
1. Maintainer approves the P5-C definitions on #226 (A = count, B = workspace-wide) and picks
   option A or B for P5-E.
2. Close and sign the P5 gate.
3. Recruit the pilot. Run `customer-interviews` before and after the board cycle.
4. Re-order P6–P11 by what the pilot shows, rather than by the current list.

**Done when** every pilot founder has finished one board cycle and the metric is recorded against
the bar above.
