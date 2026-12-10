# Founder review: why the project feels delayed (2026-12-11)

A Founder OS `start-here` diagnosis, run on master at `a6e55c4`. It is advice for the maintainer.
It is not a roadmap change: only the owner moves a gate (`rules.md` §4).

## Where Meridian is

**Stage: between Build/MVP and Launch, with validation never closed.** A working product and a
public demo exist. The repo records no customer interviews, design partners or pilot users. The PRD
is a synthesis of desk research. Real founders first appear in **P12**, the last of 13 phases,
behind nine more phases of building.

The delay is mostly sequencing, not speed. Three signs:

1. Since 2026-11-16, almost every commit has been a dependency bump.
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
