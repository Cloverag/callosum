---
name: Meridian Board OS
description: A board's record, kept with two instruments. A pen for what you do, a highlighter for what is proved.
colors:
  desk: "#ecf0f2"
  sheet: "#ffffff"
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

*Replaces "The Calm Desk", 2026-12-26 (Devguru). Written with Anthropic's frontend-design guide.*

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
- Never highlight for emphasis, for selection or for decoration.
- Violet stays reserved for Institutional Memory: the mark, the graph, its charts.

Everything else is neutral, with green, amber and red for status only.

## 3. Two voices

| Voice | Face | Used for |
|---|---|---|
| The app | Schibsted Grotesk (`font-sans`) | Every heading, label, button, number and sentence the product writes |
| The record | Literata (`font-record`) | Words people said or wrote: quotes, the text of minutes and resolutions, reasons given |

A reader can tell from the letters alone who is speaking. Never set a label or a heading in the
record face, and never set a quotation in the app face.

| Step | Class | For |
|---|---|---|
| Page | `text-[2rem] font-semibold tracking-[-0.02em]` | the one `h1`, from `PageHeader` |
| Section | `text-lg font-semibold` | `h2` |
| Entry | `text-base font-semibold` | the title of a record in a list |
| Body | `text-sm` | |
| Small | `text-xs` | dates, sources, counts. The smallest size there is |
| Passage | `font-record text-[1.0625rem]`, and one at `text-2xl` | from `Passage` |

Sentence case everywhere. No capitals, no letter-spaced labels, no monospace. `tabular-nums` only for numbers in a
column: in a date or a sentence it opens gaps around the commas.

## 4. Layout: a sheet with a margin

The desk is grey. Work lies on it as white sheets (`Card`), 10px corners, a hairline, no visible shadow.

A list of records is **one sheet of entries**, never a stack of cards. Each entry has a margin, as
minute books do. The margin holds what you search by: the date, the status, the person. The body holds
the record. `Entry` (`components/ui/entry.tsx`) draws it, by the width it has and not the window's.

```
 ┌───────────────────────────────────────────────┐
 │ 14 Mar        Reject Pricing Model B          │
 │ Approved      3 for, 1 against                │
 │               “We will not adopt it until …”  │
 ├───────────────────────────────────────────────┤
 │ 2 Feb         Hire a CFO                      │
 │ Proposed      No one has voted yet            │
 └───────────────────────────────────────────────┘
```

- On a phone the margin becomes a line above the title.
- Never put a card inside a card. Inside a sheet, separate with space or one hairline.
- Icons only where they do a job a word cannot: a search field, a close button, a file type. Never a
  decorative icon beside a heading or in a tile.
- The sidebar is words on the desk. The page you are on is a tab of sheet.
- The assistant is closed until asked for. The record gets the width.

## 5. Status

Status is a word with a coloured dot (`Badge`), never a filled pill. Amber waits, green is settled, red
needs help. Colour never stands alone; the word is always there.

## 6. Motion

CSS only. There is no animation library, so the one reduced-motion rule in `globals.css` reaches all of it.

| Token | Time | For |
|---|---|---|
| `--duration-hover` | 120ms | hover, press |
| `--duration-state` | 200ms | a dialog or drawer opening |
| `--duration-entrance` | 400ms | a page's bands arriving once (`rise-in`) |
| `--duration-reveal` | 1100ms | the highlighter being drawn, a chart drawing itself |

One ease (`--ease-out-quart`), `--stagger-step` 50ms between siblings. Pick a tier, never a number.
Nothing loops but a loading sign. The highlighter is drawn at most once per page, over the largest passage.

## 7. Colour, measured

`__tests__/palette-contrast.test.ts` holds these. Seven inks on nine surfaces.

- Light: every ink is at least 5.5:1 on every surface; the worst is 5.62:1. Ink on the mark is 10.96:1.
- Dark: the worst is 5.55:1. Ink on the mark is 6.92:1. Raised sheets are lighter than the desk, and the pen
  is pale with a dark label.
- `subtle-foreground` is for neutral surfaces only, at 4.5:1 or more. No ink but `foreground` goes on the mark.
- No gradients. The one `linear-gradient` in the stylesheet is a flat colour, there so the mark can be drawn
  along the line.
- Semantic tokens only: no raw hex, no palette steps. Tailwind v4 spelling: `rounded-(--radius-card)`.
- Both dark blocks in `globals.css` must match. `dark:` is bound to a class nothing sets; leave it so.

## 8. Words

- Name things as the reader does. "Add a document", not "Ingest". No endpoint, schema, id or rule number.
- A button says what happens, and the result uses the same verb: "Approve" gives "Approved".
- An empty page says what will be here and offers the next step.
- A failure says what failed and how to fix it (`LoadFailed`). It is never shown as an empty list or a zero.
- What was not measured is `—` with the reason, never a number. What is withheld is said, with its count.

## 9. The floor

WCAG 2.2 AA: 4.5:1 text, visible 2px focus ring, everything by keyboard, targets of 24px or more, reduced
motion respected, a page title of its own, a skip link. Works at 320px wide without sideways scrolling.
