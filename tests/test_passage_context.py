"""The line that says where a passage stands: searched and embedded with it, never part of its text.

Run the integration part deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_passage_context.py``.
"""

from __future__ import annotations

import time
import uuid

import psycopg
import pytest

from callosum import cli, ingest, llm, retrieve, store
from callosum.config import settings
from callosum.retrieve import Plan, Principal

TEXT = """# Northwind loan

Prepared for the board.

## Interest rate

It was agreed at 4%.

## Repayment

It starts in June."""


def _contexts(text: str, *spans: str, title: str = "Loan_terms", doc_type: str = "memo") -> list[str]:
    chunks = [ingest.Chunk(i, s, text.index(s), text.index(s) + len(s)) for i, s in enumerate(spans)]
    return [c.context for c in ingest.add_context(chunks, title=title, doc_type=doc_type, text=text)]


def test_a_passage_gets_its_title_its_kind_and_the_heading_above_it():
    assert _contexts(TEXT, "Prepared for", "It was agreed", "## Repayment", "It starts") == [
        "Loan terms (memo): Northwind loan",
        "Loan terms (memo): Interest rate",
        "Loan terms (memo)",  # it opens with its own heading, so the one above would mislead
        "Loan terms (memo): Repayment",
    ]


def test_a_short_line_alone_is_a_heading_and_a_sentence_or_a_speaker_is_not():
    text = "Minutes of March\n\nPricing\n\nRAJ: No.\n\nAgreed by all.\n\n---\n\nMARCUS: fine"
    assert _contexts(text, "RAJ: No.", "MARCUS: fine") == ["Loan terms (memo): Pricing"] * 2
    crlf = text.replace("\n", "\r\n")
    assert _contexts(crlf, "MARCUS: fine") == ["Loan terms (memo): Pricing"]


def test_the_line_stays_short_and_single():
    (line,) = _contexts("word " * 5_000 + "\nend", "end", title="a\nb " + "t" * 500)
    assert "\n" not in line and len(line) < 300


def test_the_context_never_touches_the_text_or_its_offsets():
    text = TEXT * 60
    plain, placed = ingest.chunk(text), ingest.add_context(ingest.chunk(text), title="Loan", doc_type="memo", text=text)
    assert len(placed) > 1
    for before, after in zip(plain, placed, strict=True):
        assert (after.text, after.start_char, after.end_char) == (before.text, before.start_char, before.end_char)
        assert text[after.start_char:after.end_char] == after.text
        assert after.indexed == f"{after.context}\n{after.text}" and before.indexed == before.text


# --- Against the real stores -------------------------------------------------


def _admin(sql: str, params: tuple = ()) -> list[tuple]:
    with psycopg.connect(settings().postgres_dsn) as conn:
        found = conn.execute(sql, params)
        return found.fetchall() if found.description else []


@pytest.fixture
def stored():
    """One document in each of two workspaces, stored as they were before there was a context."""
    made = []
    for title in ("Zephyr facility", "Other tenant"):
        ws, doc = str(uuid.uuid4()), uuid.uuid4()
        _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"ctx-{ws[:6]}", ws))
        _admin(
            "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
            " VALUES (%s, %s, %s, 'memo', %s, %s, 1)", (doc, ws, title, TEXT, str(doc)))
        for i, part in enumerate(("It was agreed at 4%.", "It starts in June.")):
            start = TEXT.index(part)
            _admin(
                "INSERT INTO chunk (workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity)"
                " VALUES (%s, %s, %s, %s, %s, %s, 1)", (ws, doc, i, part, start, start + len(part)))
        # Without the trigger, as migration 0036 leaves them.
        _admin("SET session_replication_role = replica; UPDATE chunk SET search = NULL WHERE document_id = '%s'" % doc)
        made.append((ws, doc))
    try:
        yield made
    finally:
        for ws, _ in made:
            for table in ("chunk", "document"):
                _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
            _admin("DELETE FROM workspace WHERE id = %s", (ws,))


def _found(ws: str, question: str, clearance: int = 1) -> list[str]:
    reader = Principal(id=None, name="r", role="r", clearance=clearance, workspace_id=ws)
    plan = Plan(entities=[], needs_graph=False, needs_vector=True, search_query=question)
    with store.pg(ws) as conn:
        _, evidence, _ = retrieve.gather(conn, None, question, plan, reader)
    return [e.text for e in evidence if e.said]


def test_a_heading_right_at_the_start_of_a_chunk_is_its_own_and_not_the_one_before():
    text = "# Loan\nIntro.\n## Transfers\nMoney moves.\n## Notices\nWrite to us."
    at = text.index("\n## Notices")
    [part] = ingest.add_context([ingest.Chunk(0, text[at:], at, len(text))], title="Loan", doc_type="memo", text=text)
    assert part.context == "Loan (memo)"


def test_a_million_letters_on_one_line_do_not_hold_up_the_server():
    text = "word " * 200_000
    parts = [ingest.Chunk(i, text[i * 3000:i * 3000 + 3000], i * 3000, i * 3000 + 3000) for i in range(333)]
    started = time.perf_counter()
    ingest.add_context(parts, title="Call", doc_type="transcript", text=text)
    assert time.perf_counter() - started < 1  # 4 seconds when the line was shortened for every chunk
    assert len(parts[-1].context) < 200


@pytest.mark.integration
def test_reembed_places_stored_passages_and_can_be_stopped_and_run_again(stored, monkeypatch):
    (ws, doc), (other_ws, other_doc) = stored
    embedded: list[str] = []

    def embed(texts, input_type="document"):
        embedded.extend(texts)
        return [[1.0] + [0.0] * 1023 for _ in texts]

    def embed_then_stop(texts, input_type="document"):
        if embedded:
            raise RuntimeError("stopped")
        return embed(texts)

    monkeypatch.setattr(retrieve, "embed", embed)
    assert _found(ws, "Zephyr interest rate") == []
    embedded.clear()

    monkeypatch.setattr(ingest, "embed", embed_then_stop)
    with store.pg(ws) as conn:
        assert cli._reembed_document(conn, doc) == 2
    with pytest.raises(RuntimeError, match="stopped"), store.pg(other_ws) as conn:
        cli._reembed_document(conn, other_doc)
    assert embedded == [
        "Zephyr facility (memo): Interest rate\nIt was agreed at 4%.",
        "Zephyr facility (memo): Repayment\nIt starts in June.",
    ]

    # Run again as a person would: only what was left is done, in the other workspace.
    embedded.clear()
    monkeypatch.setattr(ingest, "embed", embed)
    # Never `cli.reembed()` here: it would give every passage in the database a made-up vector.
    assert cli._reembed_workspaces([ws, other_ws]) == (2, [], False)
    assert [t for t in embedded if "Zephyr" in t] == [] and len([t for t in embedded if "Other tenant" in t]) == 2
    embedded.clear()
    assert cli._reembed_workspaces([ws, other_ws]) == (0, [], False) and embedded == []
    assert cli._reembed_workspaces([ws, other_ws], every=True) == (4, [], False) and len(embedded) == 4

    assert _found(ws, "Zephyr interest rate")[0] == "It was agreed at 4%."
    assert _found(ws, "other tenant") == []
    rows = _admin(
        "SELECT substr(d.raw_text, c.start_char + 1, c.end_char - c.start_char) = c.text, c.embedding IS NOT NULL"
        " FROM chunk c JOIN document d ON d.id = c.document_id WHERE c.workspace_id = ANY(%s::uuid[])", ([ws, other_ws],))
    assert rows == [(True, True)] * 4


@pytest.mark.integration
def test_the_title_of_a_hidden_document_is_not_given_away_by_its_words(stored, monkeypatch):
    (ws, doc), _ = stored
    monkeypatch.setattr(ingest, "embed", lambda texts, input_type="document": [[1.0] + [0.0] * 1023 for _ in texts])
    monkeypatch.setattr(retrieve, "embed", lambda *_a, **_k: [[1.0] + [0.0] * 1023])
    with store.pg(ws) as conn:
        cli._reembed_document(conn, doc)
    _admin("UPDATE document SET sensitivity = 3 WHERE id = %s", (doc,))
    _admin("UPDATE chunk SET sensitivity = 3 WHERE document_id = %s", (doc,))
    reader = Principal(id=None, name="r", role="r", clearance=1, workspace_id=ws)
    plan = Plan(entities=[], needs_graph=False, needs_vector=True, search_query="Zephyr")
    with store.pg(ws) as conn:
        assert retrieve.gather(conn, None, "Zephyr", plan, reader) == ([], [], 2)
    assert len(_found(ws, "Zephyr", clearance=3)) == 2


@pytest.mark.integration
def test_both_ways_of_filing_a_document_store_the_same_line(monkeypatch, tmp_path):
    from meridian import documents

    vectors = lambda texts, input_type="document": seen.append(list(texts)) or [[1.0] + [0.0] * 1023 for _ in texts]  # noqa: E731
    seen: list[list[str]] = []
    monkeypatch.setattr(ingest, "embed", vectors)
    monkeypatch.setattr(documents.llm, "embed", vectors)
    monkeypatch.setattr(documents, "_extract_and_record", lambda *_a: None)

    title = f"Loan-{uuid.uuid4().hex[:8]}"
    text = f"{title}\n\n{TEXT}"
    ws = str(uuid.uuid4())
    path = tmp_path / f"{title}.txt"
    path.write_text(text, encoding="utf-8")
    author = _admin("SELECT id FROM principal WHERE email = 'raj@callosum.inc'")[0][0]
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"ctx-{ws[:6]}", ws))
    _admin("INSERT INTO membership (principal_id, workspace_id, role, clearance) VALUES (%s, %s, 'founder', 4)", (author, ws))
    try:
        cli.ingest_doc(path, doc_type="memo", sensitivity=1, batch=False, no_extract=True)
        documents.intake_document(
            workspace_id=ws, title=title, doc_type="memo", raw_text=text, sensitivity=1,
            author_principal_id=str(author), author_clearance=4)
        rows = _admin(
            "SELECT c.context, c.text FROM chunk c JOIN document d ON d.id = c.document_id WHERE d.title = %s", (title,))
        assert len(rows) == 2 and rows[0] == rows[1] and rows[0][0] == f"{title} (memo)"
        assert seen[0] == seen[1] == [f"{title} (memo)\n{text}"]
    finally:
        # The audit trail is append-only, so the second workspace stays; its document does not.
        for table in ("chunk", "document"):
            column = "document_id IN (SELECT id FROM document WHERE title = %s)" if table == "chunk" else "title = %s"
            _admin(f"DELETE FROM {table} WHERE {column}", (title,))


@pytest.mark.integration
def test_a_document_that_cannot_be_embedded_does_not_hold_up_the_next_company(stored, monkeypatch):
    (ws, doc), (other_ws, _) = stored

    def embed(texts, input_type="document"):
        if down or any("Zephyr" in t for t in texts):
            raise llm.EmbeddingProviderError("this text cannot be embedded")
        return [[1.0] + [0.0] * 1023 for _ in texts]

    monkeypatch.setattr(ingest, "embed", embed)
    # Three bad documents in a row, and a model that still answers: go on.
    down = False
    assert cli._reembed_workspaces([ws, ws, ws, other_ws]) == (2, [str(doc)] * 3, False)
    # The one it could not embed is still found by its words.
    assert _admin("SELECT count(*) FROM chunk WHERE document_id = %s AND search @@ to_tsquery('english', 'agreed')", (doc,)) == [(1,)]
    down = True
    assert cli._reembed_workspaces([ws, ws, ws, other_ws], every=True) == (0, [str(doc)] * 3, True)


@pytest.mark.integration
def test_the_index_takes_an_accent_stored_apart_and_a_passage_of_any_size(stored):
    (ws, doc), _ = stored
    codes = "\n".join(f"{i:010d}" for i in range(90_000))  # too much for one tsvector, uncut
    for ordinal, text in ((90, "Mu\u0308ller signed."), (91, codes), (92, "".join(chr(0x4E00 + i % 20_000) + chr(0x4E00 + i // 20_000) + "\u4e00 " for i in range(250_000)))):
        _admin("INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity)"
               " VALUES (%s, %s, %s, %s, %s, 0, 1, 1)", (str(uuid.uuid4()), ws, doc, ordinal, text))
    found = lambda word: _admin("SELECT ordinal FROM chunk WHERE workspace_id = %s AND ordinal >= 90 AND search @@ %s::tsquery", (ws, word))  # noqa: E731
    assert found("'m\u00fcller'") == [(90,)] and found("'0000000007'") == [(91,)]
