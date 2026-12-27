"""What happens when something is down, restarted, or used by two people at once."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import psycopg
import pytest
from fastapi import HTTPException
from neo4j.exceptions import ServiceUnavailable
from pydantic import ValidationError

from callosum import extract, graph, llm, retrieve, store
from callosum.retrieve import Principal
from meridian import agenda, audit, documents, meetings, packs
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
        for table in ("audit_event", "board_pack_item", "board_pack", "extraction_failure", "proposed_change", "chunk", "document",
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
def test_one_document_that_breaks_does_not_stop_those_behind_it(ws, monkeypatch):
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    for n in range(2):
        documents.intake_document(
            title=f"Memo {n}", doc_type="memo", raw_text=f"Text {n} {ws}.", sensitivity=1, author_clearance=4,
            workspace_id=ws, schedule=lambda *_a: None)
    tried = []

    def breaks(doc_uuid, *_rest):
        tried.append(doc_uuid)
        raise ValueError("odd document")

    monkeypatch.setattr(documents, "_extract_and_record", breaks)
    documents.resume_extractions()
    ours = {r[0] for r in _admin("SELECT id FROM document WHERE workspace_id = %s", (ws,))}
    assert len(ours) == 2 and ours <= set(tried)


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
    assert state() == ("failed", 1) and calls == [text]
    documents.resume_extractions()
    assert state() == ("failed", 1) and calls == [text], "a finished document must not be read again"

    [doc] = documents.list_documents(workspace_id=ws, clearance=4)
    assert doc.extraction == "failed"

    def retry(clearance=4):
        documents.retry_extraction(doc.id, clearance=clearance, workspace_id=ws, actor_principal_id=None)

    with pytest.raises(documents.DocumentNotFound):
        retry(clearance=0)
    retry()
    assert state() == ("failed", 2) and calls == [text, text]
    monkeypatch.setattr(
        extract, "extract",
        lambda t: calls.append(t) or extract.VerifiedExtraction(entities=[], relationships=[], spans={}, failures=[]),
    )
    retry()
    assert state() == ("done", 2) and len(calls) == 3
    with pytest.raises(documents.DocumentLockedError):
        retry()


@pytest.mark.integration
def test_two_revisions_at_the_same_moment_file_one_and_can_refile_the_other(ws, monkeypatch):
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    given = {"doc_type": "memo", "sensitivity": 1, "author_clearance": 4, "workspace_id": ws,
             "schedule": lambda *_a: None}
    first = documents.intake_document(title="v1", raw_text=f"one {ws}", **given)
    both_checked = Barrier(2)
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": (
        both_checked.wait(10), [[0.01] * 1024 for _ in texts])[1])

    def revise(text):
        try:
            return documents.supersede_document(first.id, title="v2", raw_text=f"{text} {ws}", **given)[0]
        except documents.DocumentAlreadySupersededError:
            return text

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(revise, ["two", "three"]))
    [winner] = [r for r in results if not isinstance(r, str)]
    [loser] = [r for r in results if isinstance(r, str)]
    assert len(documents.list_documents(workspace_id=ws, clearance=4)) == 2

    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    third, _ = documents.supersede_document(winner.id, title="v3", raw_text=f"{loser} {ws}", **given)
    assert third.revision == 3


@pytest.mark.integration
def test_removing_a_pack_item_waits_for_the_pack_without_holding_the_item(ws, monkeypatch, until_blocked):
    """Every pack edit locks the pack, then its items. Removing did it the other way round, so
    it and a reorder at the same moment each waited for the other."""
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    doc = documents.intake_document(
        title="Memo", doc_type="memo", raw_text=f"budget {ws}", sensitivity=1, author_clearance=4,
        workspace_id=ws, schedule=lambda *_a: None,
    )
    pack = packs.create_pack(meetings.create_meeting("Q4", workspace_id=ws).id, "Pack", workspace_id=ws)
    item = packs.add_pack_item(pack.id, doc.id, workspace_id=ws, clearance=4)

    from callosum.config import settings

    with ThreadPoolExecutor(1) as pool, psycopg.connect(settings().postgres_dsn) as other_edit:
        other_edit.execute("SET lock_timeout = '3s'")
        other_edit.execute("SELECT 1 FROM board_pack WHERE id = %s FOR UPDATE", (pack.id,))
        removing = pool.submit(packs.remove_pack_item, item.id, workspace_id=ws)
        until_blocked(other_edit)
        other_edit.execute("UPDATE board_pack_item SET note = 'x' WHERE id = %s", (item.id,))
        other_edit.commit()
        removing.result(10)
    assert packs.get_pack(pack.id, workspace_id=ws, clearance=4).items == []


@pytest.mark.integration
def test_the_same_text_filed_twice_at_once_keeps_the_winners_level_in_the_graph(ws, monkeypatch):
    both_checked = Barrier(2)
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": (
        both_checked.wait(10), [[0.01] * 1024 for _ in texts])[1])

    def file(sensitivity):
        try:
            return documents.intake_document(
                title="Memo", doc_type="memo", raw_text=f"terms {ws}", sensitivity=sensitivity,
                author_clearance=4, workspace_id=ws, schedule=lambda *_a: None)
        except documents.DuplicateDocumentError:
            return None

    with ThreadPoolExecutor(2) as pool:
        [winner] = [d for d in pool.map(file, [3, 0]) if d]
    with store.neo(wait=5) as driver, driver.session() as session:
        levels = [r["s"] for r in session.run("MATCH (c:Chunk {workspace_id: $ws}) RETURN c.sensitivity AS s", ws=ws)]
        session.run("MATCH (c:Chunk {workspace_id: $ws}) DETACH DELETE c", ws=ws).consume()
    assert levels == [winner.sensitivity]


@pytest.mark.integration
def test_a_document_whose_results_could_not_be_saved_can_be_read_again(ws, monkeypatch):
    monkeypatch.setattr(llm, "embed", lambda texts, input_type="document": [[0.01] * 1024 for _ in texts])
    monkeypatch.setattr(
        extract, "extract",
        lambda t: extract.VerifiedExtraction(entities=[], relationships=[], spans={}, failures=[]))

    def broken(*_a, **_k):
        raise psycopg.OperationalError("the database went away")

    with monkeypatch.context() as m:
        m.setattr(store, "queue_proposals", broken)
        doc = documents.intake_document(
            title="Memo", doc_type="memo", raw_text=f"budget {ws}", sensitivity=1, author_clearance=4, workspace_id=ws)

    def state():
        return documents.list_documents(workspace_id=ws, clearance=4)[0].extraction

    assert state() == "failed"
    documents.retry_extraction(doc.id, clearance=4, workspace_id=ws, actor_principal_id=None)
    assert state() == "done"


def test_a_failed_filing_cleans_the_graph_before_it_lets_the_next_one_in(monkeypatch):
    """The rollback releases the hash lock; nodes deleted after it could be the next intake's."""
    order = []

    class Conn:
        def execute(self, *_a):
            return self

        def fetchone(self):
            return None

    class Pg(_Pg):
        def __enter__(self):
            return Conn()

        def __exit__(self, kind, *_exc):
            order.append("rollback" if kind else "commit")
            return False

    class Neo:
        def close(self):
            pass

    def down(*_a, **_k):
        raise ServiceUnavailable("down")

    monkeypatch.setattr(store, "pg", Pg)
    monkeypatch.setattr(store, "neo", lambda wait: Neo())
    monkeypatch.setattr(llm, "embed", lambda texts, **_k: [[0.0] for _ in texts])
    monkeypatch.setattr(audit, "record_audit_event", lambda *_a, **_k: None)
    monkeypatch.setattr(documents, "_bridge_chunk_nodes", down)
    monkeypatch.setattr(documents, "_try_unbridge", lambda *_a: order.append("clean the graph"))
    with pytest.raises(graph.GraphStoreError):
        documents.intake_document(title="T", doc_type="memo", raw_text="Some text.", sensitivity=1, author_clearance=4)
    assert order == ["commit", "clean the graph", "rollback"]  # the commit is the duplicate check
