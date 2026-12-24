"""Long lists are split, and every part still points at its exact place in the text."""

from callosum import ingest
from callosum.config import settings
from meridian import documents


def test_a_bullet_list_without_full_stops_is_split_at_line_ends():
    text = "\n".join(f"- point {i} about the budget and the hiring plan" for i in range(3000))
    parts = documents._chunk(text)
    limit = settings().chunk_tokens * ingest.CHARS_PER_TOKEN
    assert max(len(p.text) for p in parts) <= limit
    assert all(text[p.start_char:p.end_char] == p.text and p.text.strip() for p in parts)
    assert [p.ordinal for p in parts] == list(range(len(parts)))
    assert "".join(p.text for p in parts) == text
    assert all(p.text.lstrip().startswith("- point") for p in parts), "a line was cut in half"


def test_one_endless_line_is_still_split():
    assert len(documents._chunk("x" * 50_000)) > 10


def test_ordinary_text_is_left_as_the_engine_splits_it():
    text = "\n\n".join("Raj approved the budget. Priya will send it on Monday. " * 12 for _ in range(20))
    assert documents._chunk(text) == ingest.chunk(text)
