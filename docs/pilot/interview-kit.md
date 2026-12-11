# Pilot interview kit

For the concierge pilot in `docs/reviews/2026-12-11-founder-review.md`. Built with the Mom
Test discipline: ask about the founder's life and past behaviour, never about Meridian. The
moment the product is described, the answers stop being data.

**The assumption under test:** a founder preparing a real board meeting will build and
publish the pre-read in Meridian instead of Drive or email, and their directors will read it
there.

**The bar, fixed before the first interview:** at least 3 of 5 pilot founders publish their
next pre-read in Meridian, and at least half their directors read it there, within one board
cycle (about 6 weeks).

## 1. Who to talk to

**Screen** (all three must be true):
- Founder or CEO of a company between pre-seed and Series B with a **formal board** (at least
  one outside director or investor director).
- **Held a board meeting in the last 90 days.** Recent enough to remember the details.
- **Has the next one in the next 4–8 weeks.** That meeting becomes the pilot cycle.

**Not:** friends, family, advisers to this project, or anyone who has already seen the demo.
They will be kind, and kindness isn't data.

**How many:** 8–10 founder interviews, to recruit 3–5 pilot founders. For each pilot founder,
also ask permission to talk to 1–2 of their directors after the meeting.

## 2. Before the pilot: founder interview (30 minutes)

Broad to specific. Never mention Meridian. Write down what they say in their own words.

| # | Ask this | Not this | Why |
|---|---|---|---|
| 1 | Walk me through how you prepared for your last board meeting, from the first step to sending the pre-read. | "Is board prep painful?" | A story of the past can't be invented on the spot |
| 2 | Where did each piece of material live, and who pulled it together? | "Do you use too many tools?" | The real workaround, not an opinion about tools |
| 3 | Roughly how many hours did it take you, and when did you start? | "Would you like to save time?" | Gives a baseline in hours, needed for the PRD's preparation-time measure |
| 4 | Tell me about the last time something in the pack was out of date, missing, or the wrong version. What happened? | "Would version tracking help?" | Tests the P5-C pain without naming it |
| 5 | How did you send the pre-read, and how did you know who had read it? | "Do you want read receipts?" | The second half of the assumption, and the measurement gap below |
| 6 | Last time a director asked about an earlier decision, how did you find the answer? How long did it take? | "Would searchable history be useful?" | The institutional-memory pain, which is the long-term thesis |
| 7 | Has anything in the pack ever gone to someone who shouldn't have seen it? How do you decide who sees what? | "Do you need permissions?" | The clearance model, without naming it |
| 8 | What have you tried or paid for to make board prep easier? What happened to it? | "Would you pay for this?" | Money already spent is the strongest signal there is |

**Dig deeper**, on any answer worth it:
- "When was the last time that happened?"
- "What did you do next?"
- "What did that cost you, in hours, money, or an awkward conversation?"

Then stay quiet. Silence gets the real answer.

### The pilot ask, only at the very end

Only after the questions, and only to founders who described a real, recent pain:

> "We're running a small pilot of a tool for exactly the meeting you just described. Would you
> prepare and publish the pre-read for your next meeting in it? We'll help you set it up."

A yes needs a **commitment**: the date of their next meeting, a setup session in the
calendar, and agreement to introduce 1–2 directors after the meeting. A "sounds interesting"
is a no.

## 3. Signals and anti-signals

| Signal (count it) | Anti-signal (ignore it) |
|---|---|
| A specific story with a date: "the Q3 meeting, I spent Sunday on it" | "Board prep is always a pain" (a generality) |
| Hours or money already spent: a template they maintain, a paid tool they dropped, an assistant's time | "I would totally use that" |
| Emotion about a real incident: a wrong version sent, a leaked number | Compliments about the idea |
| A commitment: next meeting date, setup session booked, director intro | "Send me something to look at" |
| They ask when they can start | They describe features they'd want |

## 4. After the board cycle: founder interview (20 minutes)

About what *happened*, not how they feel about the product.

1. Walk me through how you prepared for this meeting. Where did each piece come from?
2. At what point, if any, did you go back to Drive, email or your old template? What made you?
3. How many hours did it take this time? (Compare with question 3 above.)
4. Did anything in the pack turn out to be out of date or missing? When did you find out?
5. Who did you send it to, and how?
6. What would you do differently for the next meeting? (Listen for whether Meridian is in the answer, unprompted.)
7. **The commitment test:** "Do you want to use it for the next meeting too?" A yes means
   booking the next meeting's date. Anything else is a no.

## 5. After the board cycle: director interview (10 minutes)

**The product does not record reads.** Its audit trail covers writes only, so whether a
director read the pre-read in Meridian can't be counted from the product. For this pilot it
comes from asking:

1. Where did you read the pre-read for this meeting? (Meridian, a PDF, email, printed?)
2. Was there anything you went looking for and couldn't find?
3. How does that compare with how you usually get board material from this company?

Record exactly what they say. Don't correct them if they misremember where they read it;
write down what they said.

## 6. Recording the result

One row per pilot founder, filled in after their meeting. Every figure comes from an
interview or from the product, never from an estimate.

| Founder | Meeting date | Published in Meridian? | Directors asked | Directors who read it in Meridian (self-reported) | Prep hours before | Prep hours this time | Wants it for next meeting? (date booked) |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

**Read against the bar:**
- **Go:** at least 3 of 5 published, and at least half of the directors asked read it in
  Meridian. Move to the next build step the interviews point at.
- **Pivot:** founders published but directors didn't read it there. Directors are the
  blocker, so the next work is on the reading side (a PDF export, an email digest), not
  P6–P11.
- **Kill or rethink:** fewer than 3 published. Founders won't move prep. Go back to the
  pre-pilot notes for what they *do* spend time and money on before building anything else.

Synthesise after all interviews, not after each one. Put the top three pains in the
founders' own words, the workarounds, and every commitment secured at the top of the write-up.
