"""What happens when something is down, restarted, or used by two people at once."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest
from fastapi import HTTPException
from neo4j.exceptions import ServiceUnavailable
from pydantic import ValidationError

from callosum import extract, llm, retrieve, store
from callosum.retrieve import Principal
from meridian import agenda, documents, meetings
from meridian.api import ask


# --- Asking while a dependency is down ---------------------------------------


class _Driver:
    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False


class _Pg(_Driver):
    def __init__(self, *_a):
        pass


def _ask():
    who = Principal(id=uuid.uuid4(), name="r", role="founder", clearance=4, workspace_id=str(uuid.uuid4()))
    return ask.ask_question(ask.AskRequest(question="Why?"), who)


def test_a_graph_outage_answers_503_without_a_long_wait(monkeypatch):
    waits = []

    def down(wait=60.0):
        waits.append(wait)
        raise ServiceUnavailable("down")

    monkeypatch.setattr(store, "neo", down)
    with pytest.raises(HTTPException) as exc:
        _ask()
    assert exc.value.status_code == 503 and waits == [2.0]


@pytest.mark.parametrize("error,expected", [
    (RuntimeError("Ollama error 500"), HTTPException),
    (ValueError("no object in model output"), HTTPException),
    (psycopg.OperationalError("db"), psycopg.OperationalError),
])
def test_a_model_outage_is_503_and_a_database_fault_is_not_disguised(monkeypatch, error, expected):
    monkeypatch.setattr(store, "neo", lambda wait=60.0: _Driver())
    monkeypatch.setattr(store, "pg", _Pg)

    def fail(*_a, **_k):
        raise error

    monkeypatch.setattr(retrieve, "ask", fail)
    with pytest.raises(expected):
        _ask()


def test_a_blank_question_is_invalid():
    with pytest.raises(ValidationError):
        ask.AskRequest(question="   ")


# --- Against the real stores -------------------------------------------------


def _admin(sql, params=()):
    from callosum.config import settings

    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture
def ws():
    wid = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (wid, f"rel-{wid[:6]}", wid))
    try:
        yield wid
    finally:
        for table in ("audit_event", "extraction_failure", "proposed_change", "chunk", "document",
                      "agenda_item", "meeting"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (wid,))
        _admin("DELETE FROM workspace WHERE id = %s", (wid,))


@pytest.mark.integration
def test_agenda_items_added_at_the_same_moment_all_succeed(ws):
    meeting = meetings.create_meeting("Q4", workspace_id=ws)
    first = agenda.create_agenda_item(meeting.id, "First", workspace_id=ws)

    def add(i):
        return agenda.create_agenda_item(meeting.id, f"Item {i}", position=1, workspace_id=ws)

    def edit(_):
        return agenda.update_agenda_item(first.id, expected_version=1, title="First, edited", workspace_id=ws)

    with ThreadPoolExecutor(9) as pool:
        edited = pool.submit(edit, 0)
        list(pool.map(add, range(8)))
        edited.result()
    items = agenda.list_agenda_items(meeting.id, workspace_id=ws)
    assert [i.position for i in items] == list(range(1, 10))


@pytest.mark.integration
def test_an_extraction_lost_to_a_restart_is_finished_once(ws, monkeypatch):
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    calls = []

    def fake(text):
        calls.append(text)
        raise RuntimeError("model down")  # recorded in quarantine, one row per chunk

    monkeypatch.setattr(extract, "extract", fake)
    text = f"Raj approved the budget {ws}."
    documents.intake_document(
        title="Memo", doc_type="memo", raw_text=text, sensitivity=1, author_clearance=4,
        workspace_id=ws, schedule=lambda *_a: None,  # the server stops before the job runs
    )

    def state():
        mark = _admin("SELECT metadata->>'extraction' FROM document WHERE workspace_id = %s", (ws,))[0][0]
        return mark, _admin("SELECT count(*) FROM extraction_failure WHERE workspace_id = %s", (ws,))[0][0]

    assert state() == ("pending", 0) and calls == []
    documents.resume_extractions()
    assert state() == ("done", 1) and calls == [text]
    documents.resume_extractions()
    assert state() == ("done", 1) and calls == [text], "a finished document must not be read again"
