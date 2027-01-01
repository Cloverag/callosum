"""Document loading, chunking, and embedding.

Chunks carry true character spans into the source document. That is what lets an
evidence quote resolve to `document.raw_text[start:end]` — an exact highlight, not
"somewhere in this paragraph." Provenance is only as precise as the offsets you kept.
"""

import datetime as dt
import hashlib
import re
from bisect import bisect_right
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from callosum.config import settings
from callosum.llm import embed  # re-exported: callers import it from here


@dataclass
class Chunk:
    ordinal: int
    text: str
    start_char: int  # inclusive offset into the document's raw_text
    end_char: int    # exclusive
    context: str = ""  # one line that places the passage. Searched, never quoted: see `add_context`

    @property
    def indexed(self) -> str:
        """What is embedded. Quotes are looked for in `text` alone."""
        return f"{self.context}\n{self.text}" if self.context else self.text


def load(path: Path) -> str:
    """Extract plain text from a PDF, DOCX, or text file."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        import pypdf  # on first use, both: they are slow to import

        reader = pypdf.PdfReader(str(path))
        return "\n\n".join(page.extract_text() or "" for page in reader.pages)
    if suffix == ".docx":
        import docx

        d = docx.Document(str(path))
        parts = [p.text for p in d.paragraphs if p.text.strip()]
        for table in d.tables:
            for row in table.rows:
                parts.append(" | ".join(c.text.strip() for c in row.cells))
        return "\n".join(parts)
    if suffix in (".txt", ".md", ".vtt"):
        return path.read_text(encoding="utf-8", errors="replace")
    raise ValueError(f"Unsupported file type: {suffix}")


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ~4 characters per token, the standard English approximation. Used only to *size*
# chunks, never to bill or budget. tiktoken would be wrong here anyway — it is
# OpenAI's tokenizer and mismatches both of our providers.
CHARS_PER_TOKEN = 4


def chunk(
    text: str, target_tokens: int | None = None, overlap_tokens: int | None = None
) -> list[Chunk]:
    """Split text into overlapping chunks on paragraph boundaries, preserving offsets.

    We pack whole paragraphs rather than slicing at a fixed offset. In a board
    transcript a paragraph is usually one speaker's turn, and cutting Priya's
    objection in half is how you lose the OPPOSED edge the system exists to record.
    Overlap carries trailing paragraphs forward, so a decision stated at a chunk
    boundary keeps its rationale attached.

    Each chunk is a *contiguous span* of the original text — carried-over paragraphs
    are adjacent to the ones that follow them — so `text[c.start_char:c.end_char]`
    reproduces the chunk exactly. Every downstream offset depends on that invariant.
    """
    cfg = settings()
    target = (target_tokens or cfg.chunk_tokens) * CHARS_PER_TOKEN
    overlap = (overlap_tokens or cfg.chunk_overlap_tokens) * CHARS_PER_TOKEN

    # (start, end) spans of each paragraph in the ORIGINAL text — not stripped copies,
    # so offsets stay true.
    # The blank-line check must stop at the first newline (`[^\S\n]`, not `\s`): scanning past
    # it re-reads every following blank line, which is quadratic on a run of them.
    spans = [
        (m.start(), m.end())
        for m in re.finditer(r"[^\n]+(?:\n(?![^\S\n]*\n)[^\n]+)*", text)
        if text[m.start() : m.end()].strip()
    ]
    if not spans:
        return []

    chunks: list[Chunk] = []
    current: list[tuple[int, int]] = []

    def flush() -> None:
        if not current:
            return
        start, end = current[0][0], current[-1][1]
        chunks.append(Chunk(len(chunks), text[start:end], start, end))

    def size_of(group: list[tuple[int, int]]) -> int:
        return group[-1][1] - group[0][0] if group else 0

    for span in spans:
        para_len = span[1] - span[0]

        # A single paragraph over budget (a wall-of-text PDF page) is split on
        # sentence boundaries. Offsets still come from the original text.
        if para_len > target:
            for m in re.finditer(r"[^.!?]+[.!?]*", text[span[0] : span[1]]):
                sub = (span[0] + m.start(), span[0] + m.end())
                if current and size_of(current) + (sub[1] - sub[0]) > target:
                    flush()
                    current = _carry_overlap(current, overlap)
                current.append(sub)
            continue

        if current and size_of(current) + para_len > target:
            flush()
            current = _carry_overlap(current, overlap)

        current.append(span)

    flush()
    return chunks


def _carry_overlap(
    current: list[tuple[int, int]], overlap: int
) -> list[tuple[int, int]]:
    """Keep trailing paragraphs from the previous chunk, up to the overlap budget."""
    carried: list[tuple[int, int]] = []
    size = 0
    for span in reversed(current):
        length = span[1] - span[0]
        if size + length > overlap:
            break
        carried.insert(0, span)
        size += length
    return carried


def _one_line(text: str) -> str:
    """File names use "_" for a space. A page with no line breaks has a very long first line."""
    return " ".join(text.replace("_", " ").split())[:120]


def add_context(chunks: list[Chunk], *, title: str, doc_type: str, text: str) -> list[Chunk]:
    """Give each chunk one line saying where it stands: its document, and the heading above it.

    "It was agreed at 4%." is found by neither its words nor its meaning when only the title or
    the heading names the loan. A heading is a Markdown one, or a short line that stands alone and
    neither ends like a sentence nor holds a colon ("RAJ: fine"). Above the first heading, the
    document's first line serves.
    """
    lines = text.split("\n")
    headings: list[tuple[int, str]] = []
    at = 0
    for i, raw in enumerate(lines):
        line = raw.strip()
        alone = not (i and lines[i - 1].strip()) and not (i + 1 < len(lines) and lines[i + 1].strip())
        if line and (
            not headings
            or re.match(r"#{1,6}\s+\S", line)
            or (alone and len(line) <= 80 and line[0].isalnum() and line[-1] not in ".,;?!" and ":" not in line)
        ):
            headings.append((at, _one_line(line.lstrip("# "))))
        at += len(raw) + 1

    starts = [start for start, _ in headings]
    for c in chunks:
        opens = c.start_char + len(c.text) - len(c.text.lstrip())
        i = bisect_right(starts, opens) - 1
        # A chunk that opens with its heading already has it.
        heading = headings[i][1] if i >= 0 and starts[i] < opens else ""
        c.context = f"{_one_line(title)} ({_one_line(doc_type)})" + (f": {heading}" if heading else "")
    return chunks


#: How much of a document `written_on` needs to see.
HEAD = 600
_MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
_MONTH = (
    r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?"
    r"|nov(?:ember)?|dec(?:ember)?)\b\.?")
_DATE = re.compile(
    rf"\b(\d{{4}})-(\d\d)-(\d\d)\b|\b(\d{{1,2}})(?:st|nd|rd|th)? {_MONTH},? (\d{{4}})\b"
    rf"|\b{_MONTH} (\d{{1,2}})(?:st|nd|rd|th)?,? (\d{{4}})\b", re.IGNORECASE)
_DATED = re.compile(r"\W*(?:date|dated|sent|issued|written)\b", re.IGNORECASE)


def written_on(title: str, head: str) -> dt.date | None:
    """The day a document says it was written: on its "Date:" line, in its title, or on a short line at
    its head. None when it does not say. A date inside a sentence is about something else, and "03/04/2026"
    is two different days, so neither counts. `head` is the first `HEAD` letters of the text.
    """
    lines = [line.strip() for line in head.splitlines()]
    if len(head) >= HEAD:
        lines = lines[:-1]  # cut off, so a sentence could pass for a short line
    short = [line for line in lines if line and len(line) <= 100 and line[-1] not in ".!?"]
    for line in [*filter(_DATED.match, lines), title.replace("_", " "), *short]:
        for iso_year, iso_month, iso_day, d1, m1, y1, m2, d2, y2 in _DATE.findall(line):
            month = int(iso_month) if iso_month else _MONTHS.index((m1 or m2)[:3].lower()) + 1
            try:
                day = dt.date(int(iso_year or y1 or y2), month, int(iso_day or d1 or d2))
            except ValueError:  # 31 June
                continue
            if day <= dt.date.today():  # a day to come is a plan, not when this was written
                return day
    return None


# Glyph equivalence classes: the same character in different encodings. Models
# habitually emit typographic punctuation ('smart quotes') where the source has
# ASCII, and vice versa. Treating those as mismatches would count faithful quotes
# as fabrications and corrupt the failure statistics. This is normalization, not
# fuzziness — a paraphrase still fails.
_GLYPH_CLASSES = {
    "'": "['‘’ʼ]",
    "‘": "['‘’ʼ]",
    "’": "['‘’ʼ]",
    '"': "[\"“”]",
    "“": "[\"“”]",
    "”": "[\"“”]",
    "-": "[-‐‑–—]",
    "–": "[-‐‑–—]",
    "—": "[-‐‑–—]",
    "…": r"(?:…|\.\.\.)",
}


def _token_pattern(token: str) -> str:
    return "".join(_GLYPH_CLASSES.get(ch, re.escape(ch)) for ch in token)


#: What may sit between two tokens of a located quote: horizontal whitespace, or a
#: single line break with indentation on either side — never a blank line.
#:
#: `\r` is in the horizontal class rather than treated as a line terminator so CRLF
#: input reflows like LF. Leaving it out silently broke every CRLF document, which is
#: most of what arrives from Windows and from email.
#:
#: The lookahead refuses a second line break: a blank line is never bridged.
#:
#: `*+` and `++` never give characters back. A token cannot start with whitespace, so a
#: shorter run could not match either, and retrying each length is quadratic on a long run.
_REFLOW = r"(?:[ \t\r]*+\n[ \t\r]*+(?!\n)|[ \t\r]++)"


#: Kept: ranking looks for the same quotes in passage after passage, and building the pattern took longer
#: than searching with it.
@lru_cache(maxsize=2048)
def _quote_pattern(quote: str) -> re.Pattern[str] | None:
    tokens = quote.split()
    return re.compile(_REFLOW.join(map(_token_pattern, tokens)), re.IGNORECASE) if tokens else None


def locate(quote: str, haystack: str) -> tuple[int, int] | None:
    r"""Find a quote's exact character span, tolerating reflowed whitespace and
    typographic-vs-ASCII punctuation.

    Models reflow quotes across line breaks and swap quote/dash glyphs — the text is
    faithful but the bytes are not. So we match a whitespace-flexible, glyph-class
    regex, and return offsets into the *original* string so the span highlights
    correctly.

    Deliberately NOT fuzzy beyond whitespace, case, and glyph equivalence. A
    paraphrase is a fabrication, and it must not be located.

    Reflow is matched WITHIN a block, never ACROSS one. `\s+` would happily bridge a
    blank line, so a quote could be assembled from the end of one speaker's turn and
    the start of the next — text that appears verbatim in the document while never
    having been said by anyone. `_REFLOW` allows horizontal whitespace and at most one
    line break with surrounding indentation, and the negative lookahead refuses a
    second line break.

    THIS BOUNDS THE THESIS: an edge is verified because its evidence quote was located,
    so what `locate()` accepts is what "verified" means. Widening it is a claim about
    the corpus and must be measured, not argued.
    """
    pattern = _quote_pattern(quote)
    match = pattern.search(haystack) if pattern else None
    return (match.start(), match.end()) if match else None


__all__ = ["Chunk", "load", "content_hash", "chunk", "add_context", "locate", "embed"]
