# P6.5-B and P6.5-E: what both maintainers decide first

**Status:** B was accepted with every recommended answer on 2027-01-01 and is built (ADR-021). E is
proposed, and nothing of it is built. Both maintainers must agree (`ROADMAP.md`, P6.5). Answer each numbered question with the recommendation or with something else.

## B. Join by invitation

**Today.** Somebody new signs in and is refused, because login never creates a person (ADR-011).
An operator adds them to the database by hand, and they send their account ID to a founder.

**Proposal.** A founder or an admin writes a name, an email and a role, and gets a link. Meridian
sends nothing: they send the link themselves. The new person opens it, sees which company invites
them and as what, and signs in. Only then are the person, their login and their membership created,
together or not at all, and the link stops working.

**What stays of ADR-011.** A stranger with no invitation is still refused, and nothing is stored about
them. The rule becomes: a person is created by an invitation that somebody with the authority made,
never by a login alone.

**How it is kept safe**

- The link holds a long random secret. The database keeps only its hash, so a copy of the database
  cannot be used to join.
- The runtime role still cannot insert people or logins. One database function does it, takes the
  secret, and takes the role from the invitation, never from the request. `0029` made companies this way.
- Nobody invites above their own level. If the inviter has lost their own access by the time the link
  is used, it no longer works. Both rules are ADR-019's.
- Making, using and withdrawing an invitation are in the audit trail, and tries are rate limited.

| # | Question | Recommended | Why |
|---|---|---|---|
| B1 | May whoever holds the link use it, or only the invited email? | Only the invited email, as the login provider has verified it | A forwarded link would let a stranger onto a board |
| B2 | Who may invite? | Founders and admins | The others already ask through ADR-019's queue |
| B3 | How long does a link live? | 7 days, and it can be withdrawn | Long enough for a busy director |
| B4 | How does the first founder of a new company get in? | We send them an invitation from the command line, until the pilot (P12) | Open sign-up lets anybody create an account here, which is what ADR-011 refused |

B4 matters for P6.5's exit, which says "a founder nobody helps can join". With the recommendation we
still help with that one step. If that is not acceptable, B4 becomes open sign-up, and needs its own limits.

## E. Basic usage numbers (PRD §14)

**Three numbers, and what each needs**

| Number | What is recorded | New? |
|---|---|---|
| Preparation time: from the first agenda item to the published pack | Nothing: both moments are in the audit trail | No |
| Whether the pack was opened before the meeting | One row for each person and pack: the first time only | Yes |
| Whether an answer helped | Yes or no, with the date. Not the question, and not the answer | Yes |

Never recorded: titles, text, questions, answers, how long somebody read, or which pages.

| # | Question | Recommended | Why |
|---|---|---|---|
| E1 | What does a founder see about a pack? | "3 of 5 opened it", without names | A director who feels watched stops reading in Meridian. We still store who, to count each person once |
| E2 | Who sees the numbers? | Founders and admins of that company. We see totals only in a pilot, with the company's agreement | They are the company's |
| E3 | How are people told? | One line on the pack: "The founder sees how many people opened this, not who", and a paragraph on the Privacy page | They are told where it happens |
| E4 | How long is it kept? | 12 months, then deleted by a job | Four board meetings give a trend. **This is the first thing Meridian would delete by itself**, so it needs a clear yes |
| E5 | In the public demo? | Off | Visitors there never agreed to anything |

## If the answer is yes

B is one migration, one database function, two pages and an ADR that replaces ADR-011. E is one
migration, one line on the pack, a yes/no under each answer, and a small table for founders. They do not
depend on each other, and either can come first.
