---
name: Meridian Board OS
description: A board's record, kept with two instruments. A pen for what you do, a highlighter for what is proved.
colors:
  desk: "#ecf0f2"
  sheet: "#ffffff"
  cover: "#12294b"
  ribbon: "#ffc247"
  ink: "#102127"
  pen: "#184684"
  mark: "#dbcaff"
  memory: "#6f3fae"
typography:
  app: "Schibsted Grotesk"
  record: "Literata"
rounded: { control: "8px", card: "10px", modal: "14px" }
---

# Design system: the pen and the highlighter

*Replaces "The Calm Desk", 2026-12-26 (Devguru). Written with Anthropic's frontend-design guide. The cover, the
people, the timeline and the assistant's place were added the same day, after the owner found the first version dull.*

## 1. The brief

- **Subject:** the record of a startup's board: what was said, what was decided, who owes what.
- **Reader:** a founder in the hour before a meeting, or a director checking what was agreed.
- **The job of every page:** say what needs a person, and show the words that prove the rest.

What makes this product different is one mechanism: a fact is kept only when its exact words are
found in a source document. The design makes that mechanism visible, and nothing else is loud.

## 2. The two instruments

**The pen** is ink blue (`accent`). It marks what a person does: the main button, links, focus, the
selected thing. One primary button per view.

**The highlighter** is violet (`mark`). It is drawn only over words that were found, letter for letter,
in a source. This is the signature of the product, and it is a claim:

- Use `<Passage>` (`components/ui/passage.tsx`). Never draw the mark by hand.
- `verified` draws the mark. A quote that was not found, or that nobody has checked, is set in
  the same face **without** it. What the AI wrote itself is never marked, even beside a marked quote. The difference between the two is the point.
- The name of a source is a link (`DocumentLink`) to that document's page, at the words. The page lists the passages
  on record, then gives the whole text with each one marked where it stands (`SourceText`, which looks for the words itself).
  A fact that waits for approval can open the lines round it (`LinesAround`).
- Never highlight for emphasis, for selection or for decoration.
- Violet stays reserved for Institutional Memory: the mark, the graph, its charts.

### The cover, the ribbon and the people

- **The cover** (`cover`) is the bound book the work lies in: the sidebar, the frame round the page, and the one
  band that opens Today. Nothing else is filled with it.
- **The ribbon** (`ribbon`) marks your place: the page you are on, and today on the board's timeline. It is never a
  status and never a button.
- **People** have a face: `Monogram`, their initials in a shade that stays theirs. The name is always written beside it.

Everything else is neutral, with green, amber and red for status only.

### Five combinations

The reader chooses in Settings: Midnight (the default, in `globals.css`), Pine, Claret, Marigold and Graphite
(`palettes.css`). A combination changes the cover, the ribbon, the pen and the greys. It never changes what carries a
meaning: the status colours and the violet of Institutional Memory are the same in all five, light and dark.
The choice stays on the device (`lib/look.ts`). A new combination has to pass `palette-contrast.test.ts`.

### Memo

Memo is an elephant, because elephants do not forget. It wears the ribbon's colour and a blanket in a light
tint of the pen's, so it shows on the dark cover.
One animal in two drawings: `MemoFlat`, flat, down to the size of an icon, and `Memo`, built of blocks in CSS.

- Pressing it plays one trick and says the next thing that is waiting, with "Show me" to open it. Dragging, or the
  arrow keys, turns the one made of blocks. It never moves or speaks by itself.
- It stands on Today, in the empty assistant, in Settings, at the sign-in and on a page that does not exist. The flat one
  is beside every empty list, on the "Ask Meridian" button, and waits with the reader for an answer.
- Never beside a quote, a decision or a confidential record: there it would be decoration on evidence.
- One Memo at a time: the one on Today leaves while the panel, which has its own, stands beside the page.
- Its words never cover the headline. On a phone they open below the questions.
- Settings offers 3-D, 2-D and Hidden.

## 3. Two voices

| Voice | Face | Used for |
|---|---|---|
| The app | Schibsted Grotesk (`font-sans`) | Every heading, label, button, number and sentence the product writes |
| The record | Literata (`font-record`) | Words out of a source, and nothing else: quotes, passages, the text of a document. What a person typed as the record (a reason, minutes, a resolution) is in the plain face, or it would pass for a quote |

A reader can tell from the letters alone who is speaking. Never set a label or a heading in the
record face, and never set a quotation in the app face.

| Step | Class | For |
|---|---|---|
| Page | `text-4xl font-bold tracking-[-0.03em]` | the one `h1`, from `PageHeader` |
| Section | `text-lg font-semibold` | `h2` |
| Entry | `text-base font-semibold` | the title of a record in a list |
| Body | `text-sm` | 15px |
| Small | `text-xs` | 13px: dates, sources, counts. The smallest size there is |
| Passage | `font-record text-[1.0625rem]`, and one at `text-2xl` | from `Passage` |

Sentence case everywhere. No capitals, no letter-spaced labels, no monospace. `tabular-nums` only for numbers in a
column: in a date or a sentence it opens gaps around the commas.

## 4. Layout: a sheet with a margin

The desk is grey. Work lies on it as white sheets (`Card`), 10px corners, a hairline, no visible shadow.

A list of records is **one sheet of entries**, never a stack of cards. Each entry has a margin, as
minute books do. The margin holds what you search by: the date, the status, the person. The body holds
the record. A third column, `aside`, holds who stood where, or who owes it. `actions` come last, once the record has
been read. `Entry` (`components/ui/entry.tsx`) draws all of it, by the width it has and not the window's.

```
 ┌───────────────────────────────────────────────┐
 │ 14 Mar        Reject Pricing Model B          │
 │ Passed        3 for, 1 against                │
 │               “We will not adopt it until …”  │
 ├───────────────────────────────────────────────┤
 │ 2 Feb         Hire a CFO                      │
 │ Proposed      No one has voted yet            │
 └───────────────────────────────────────────────┘
```

- On a phone the margin becomes a line above the title, and the aside comes under the record.
- The menu has seven places (`lib/pages.ts`). The other pages are tabs of a place. A new page joins a place; it does
  not add to the menu.
- Never put a card inside a card. Inside a sheet, separate with space or one hairline.
- Icons help the eye find a line in a list of places or actions: the sidebar, what needs you, the assistant's
  actions. Never beside a heading, and never without its word.
- The page and the assistant are two sheets of desk, side by side in the cover.

### The assistant

"Ask Meridian" is the button at the top right of every page, and the field that opens Today. It opens a panel on
the right: a column from 1280px, a drawer below. The button, the panel's own button, Escape and Ctrl+J close it. From the page beside it, Ctrl+J goes to it. The
conversation stays while the reader moves between pages, and is never stored.

- **It asks and it does.** Plain requests ("What needs me?", "Add a commitment to…", "Open Board packs") are read by
  fixed phrases in `lib/commands.ts`, so they work when the AI does not. Everything else is a question for the AI.
- **It opens; a person saves.** A request to add something opens the same form the page uses. Only a click on Save or
  Approve writes. The panel shows one fact at a time; on the page a person may tick several and approve those.
- Lists in the panel are live records, not AI writing. When the AI is down the panel says so, and shows the records
  that share words with the question, never as an answer.

## 5. Status

Status is a word with a coloured dot (`Badge`), never a filled pill. Amber waits, green is settled, red
needs help. The blue of a status is its own (`info`), not the pen's, or "Proposed" would turn green in Pine.
A ring is not begun, a filled dot is. Colour never stands alone; the word is always there.

A decision has "Passed" or "Not passed", never "Approved": "Reject Model B, approved" reads as a contradiction. Late work
says "Overdue" wherever it is shown (`commitmentState`). A stance on a decision to reject says so ("Against rejecting it",
`stanceLabel`), or it reads as a double negative. An outcome is asked for only once the meeting has begun (`awaitsOutcome`).
A passed decision that a later one replaced says so everywhere (`DecisionBadge`).

Names a person joined are drawn as one, with "also" and the other names (`joinAliases`).

What cannot be undone asks first, approving a fact as much as rejecting it. The safe answer comes first and has the focus,
and the other is red when it takes something away.

A fact that was decided keeps its place in the list. If the list closed up, a second click would decide the next one.

After each reply the panel offers three next questions, at the end of the reply, where reading stops. They are made from the
question and the record (`lib/next-questions.ts`), never by the AI, and none was asked before in this chat.

Back closes what is open over the page first (`lib/use-back.ts`), and asks when something was typed.

## 6. Motion

CSS only. There is no animation library, so the one reduced-motion rule in `globals.css` reaches all of it.

| Token | Time | For |
|---|---|---|
| `--duration-hover` | 120ms | hover, press |
| `--duration-state` | 200ms | a dialog, a drawer or the assistant opening |
| `--duration-entrance` | 400ms | a page's bands arriving once (`rise-in`) |
| `--duration-reveal` | 1100ms | the highlighter being drawn, a chart drawing itself |

One ease (`--ease-out-quart`), `--stagger-step` 50ms between siblings. Pick a tier, never a number.
Nothing loops but a loading sign. The highlighter is drawn at most once per page, over the largest passage.

## 7. Colour, measured

`__tests__/palette-contrast.test.ts` holds these. Seven inks on nine surfaces.

- Light: every ink is at least 5.5:1 on every surface; the worst is 5.62:1. Ink on the mark is 10.96:1.
- Dark: the worst is 5.29:1. Ink on the mark is 6.92:1. Raised sheets are lighter than the desk, and the pen
  is pale with a dark label.
- `subtle-foreground` is for neutral surfaces only, at 4.5:1 or more. No ink but `foreground` goes on the mark.
- On the cover: its words are at least 7:1, its quieter words and the ribbon 5.5:1. Initials are 4.5:1 or more on every shade.
- The dark theme is navy, not black: the same cover, with the lights off.
- No gradients. A mask may fade the tabs at the edge of a small screen; it paints nothing. The one `linear-gradient` in the stylesheet is a flat colour, there so the mark can be drawn
  along the line.
- Semantic tokens only: no raw hex, no palette steps. Tailwind v4 spelling: `rounded-(--radius-card)`.
- Both dark blocks in `globals.css` must match. `dark:` is bound to a class nothing sets; leave it so.

## 8. Words

- Name things as the reader does. "Add a document", not "Ingest". No endpoint, schema, id or rule number.
- Why a form was not saved is said beside its button (`Dialog failed`, `SaveFailed`), never in the part that scrolls.
- Back returns to the line the reader left (`use-return.ts`).
- What the documents of a meeting name and nobody recorded is listed with "Record it" (`Unrecorded`), and again before the meeting is closed.
- A decision named in the documents says who took a side on it, in their words, and whether they are on the People list.
- An order the panel cannot carry out is answered as an order. Records that only share its words are never offered as the answer to a question without saying so.
- "Who was against it?" goes with the question before it.
- A link inside a sentence is underlined. One that stands alone, such as "See the source", is not.
- An answer from the AI is drawn from text nodes: bold, headings and lists, never HTML. Its sources are [1], [2], and every number is in the list under it.
- "Nothing on record" never stands alone: only facts are searched, so the line says that a document may still say it.
- A quote is shown under a question only when it shares more than one word with it. A highlight reads as proof.
- A passed decision reads "Checking…" until the memory has answered, and "Passed when recorded" when it cannot.
- "By decision" has three columns: people, decisions, and all that belongs to them. No drawing opens too small to read.
- The panel never brings up what few may read unless the question is about it.
- The last button of a form repeats the one that opened it ("Add decision", "Record update"). Enter in a line of text presses it.
- A button says what happens, and the result uses the same verb: "Approve" gives "Approved: …", said on the page (`ui/said.tsx`).
- A form names what is still needed beside its button. What was typed is kept if the form is closed, in the tab's memory
  only, never in browser storage: it may be confidential.
- An empty page says what will be here and offers the next step. Board packs and Minutes list the meetings that have none.
- A failure says what failed and how to fix it (`LoadFailed`). It is never shown as an empty list or a zero.
- What was not measured is `—` with the reason, never a number. What is withheld is said, with its count.

## 9. The floor

WCAG 2.2 AA: 4.5:1 text, visible 2px focus ring, everything by keyboard, targets of 24px or more, reduced
motion respected, a page title of its own, a skip link. Works at 320px wide without sideways scrolling.
