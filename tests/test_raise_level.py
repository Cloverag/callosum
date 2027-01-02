"""Closing a document that was filed at too low a level (ROADMAP P8.5, 30).

Whoever could read it before must find nothing of it afterwards: not its title, its words, a passage, a
fact it proves, or the two names somebody was asked about. Nothing is deleted, and no level goes down.
"""

import uuid
from types import SimpleNamespace

import psycopg
import pytest
from neo4j.exceptions import ServiceUnavailable

from tests.test_document_versions import (  # noqa: F401 - the fixtures; also skips when ungated
    CONFIDENTIAL,
    INTERNAL,
    INVESTOR,
    PUBLIC,
    _admin,
    _admin_rows,
    _cleanup,
    _intake,
    _joins,
    _signed_in,
    _supersede,
    mock_llm_embed,
    restore_client,
    stub_extraction,
)
from tests.test_graph_rbac_integration import SECRET, _get, scene  # noqa: F401 - `scene` is a fixture

from callosum import store
from meridian import commitments, documents
from meridian.api import conflicts as conflicts_api

pytestmark = pytest.mark.integration

TEXT = "Halberd pay is 185K from March."
WHY = "It names a salary"


@pytest.fixture
def b(restore_client):  # noqa: F811
    founder, me, ws = _signed_in("raise", "founder")
    founder.app.include_router(conflicts_api.router)
    people = [me]
    made = SimpleNamespace(founder=founder, me=me, ws=ws)

    def joins(role):
        client, pid = _joins(ws, role)
        people.append(pid)
        client.app.include_router(conflicts_api.router)
        return client

    made.joins = joins
    yield made
    for table in ("entity_conflict", "node_version"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    for table in ("note_suggestion", "meeting_note", "commitment", "decision_evidence", "decision", "board_member", "meeting"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    driver = store.neo(wait=5)
    with driver.session() as session:
        session.run("MATCH (n) WHERE n.workspace_id = $ws DETACH DELETE n", ws=ws).consume()
    driver.close()
    _cleanup(people, [ws])


def _raise(client, doc_id, level, reason=WHY):
    return client.post(f"/api/documents/{doc_id}/raise-level", json={"sensitivity": level, "reason": reason})


def _levels(ws):
    """What both stores hold for every document: its own level, and those of its passages."""
    with store.neo(wait=5) as driver, driver.session() as session:
        graph = {r["d"]: r["levels"] for r in session.run(
            "MATCH (c:Chunk {workspace_id: $ws}) RETURN c.document_id AS d, collect(DISTINCT c.sensitivity) AS levels", ws=ws)}
    return {
        r["title"]: (r["sensitivity"], r["levels"], graph[str(r["id"])])
        for r in _admin_rows(
            "SELECT d.id, d.title, d.sensitivity, array_agg(DISTINCT c.sensitivity) AS levels"
            " FROM document d JOIN chunk c ON c.document_id = d.id WHERE d.workspace_id = %s GROUP BY d.id", (ws,))
    }


def test_nothing_of_it_is_left_for_who_could_read_it(b):
    doc = _intake(b.founder, "Halberd review", TEXT, INVESTOR)
    [chunk] = _admin_rows("SELECT id FROM chunk WHERE document_id = %s", (doc["id"],))
    _admin(
        "INSERT INTO entity_conflict (workspace_id, name_a, type_a, name_b, type_b, similarity, chunk_id_a, quote_a, sensitivity)"
        " VALUES (%s, 'Halberd', 'Person', 'Halbert', 'Person', 0.9, %s, %s, 1)", (b.ws, chunk["id"], TEXT),
    )
    investor, director = b.joins("investor"), b.joins("director")
    at = f"/api/documents/{doc['id']}"
    everything = (at, f"{at}/text", f"{at}/versions", f"{at}/level-history", "/api/documents",
                  "/api/documents/page?limit=5", "/api/documents/quarantine")
    assert TEXT in investor.get(f"{at}/text").json()["text"]

    raised = _raise(b.founder, doc["id"], CONFIDENTIAL)
    assert raised.status_code == 200, raised.text
    assert raised.json()["sensitivity"] == CONFIDENTIAL

    for url in everything:
        answer = investor.get(url)
        assert "Halberd" not in answer.text, url
        # "Not found" repeats the id that was asked for. A list would be telling it.
        assert url.startswith(at) or doc["id"] not in answer.text, url
    assert [investor.get(url).status_code for url in everything[:4]] == [404] * 4
    assert director.get(f"{at}/text").json()["text"] == TEXT  # still whole, for who may read it
    assert _levels(b.ws) == {"Halberd review": (3, [3], [3])}
    assert _admin_rows("SELECT sensitivity FROM entity_conflict WHERE workspace_id = %s", (b.ws,)) == [{"sensitivity": 3}]


def test_the_facts_it_proves_close_with_it(scene, b):  # noqa: F811
    """`scene` is a company of its own, with real facts in the graph."""
    assert "Alice" in _get(scene["ws"], 1).text
    _admin("INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, 'founder', 4, true)", (b.me, scene["ws"]))
    try:
        documents.raise_level(scene["open_doc"], 2, WHY, author_clearance=4, workspace_id=scene["ws"], actor_principal_id=b.me)
        low, high = _get(scene["ws"], 1), _get(scene["ws"], 2).json()
        assert "Alice" not in low.text and low.json()["relationships"] == []
        assert "Alice was present" in {r["quote"] for r in high["relationships"]}
    finally:
        for table in ("audit_event", "record_correction", "membership"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (scene["ws"],))


def test_newer_versions_close_with_it_and_older_ones_do_not(b):
    one = _intake(b.founder, "One", "First words.", PUBLIC)
    two = _supersede(b.founder, one["id"], "Two", "Second words.", PUBLIC).json()
    three = _supersede(b.founder, two["id"], "Three", "Third words.", INTERNAL).json()
    _supersede(b.founder, three["id"], "Four", "Fourth words.", CONFIDENTIAL)

    assert _raise(b.founder, two["id"], INTERNAL).status_code == 200
    assert {t: own for t, (own, _, _) in _levels(b.ws).items()} == {"One": 0, "Two": 2, "Three": 2, "Four": 3}
    assert _raise(b.founder, one["id"], CONFIDENTIAL).status_code == 200
    assert set(map(str, _levels(b.ws).values())) == {"(3, [3], [3])"}
    # Each says for itself who did it, from what, and why.
    told = b.founder.get(f"/api/documents/{two['id']}/level-history").json()["raised"]
    assert [(c["changes"], c["reason"]) for c in told] == [
        ({"sensitivity": {"from": "0", "to": "2"}}, WHY), ({"sensitivity": {"from": "2", "to": "3"}}, WHY)]
    assert all(c["corrected_by"] for c in told)
    events = _admin_rows("SELECT payload FROM audit_event WHERE workspace_id = %s AND action = 'updated'", (b.ws,))
    assert len(events) == 4 and WHY not in str(events)


def _two_names(b):
    """One name in each of two open documents, and the question whether they are the same person."""
    docs = [_intake(b.founder, f"About {n}", f"{n} was there.", INVESTOR) for n in ("Halberd", "Halbert")]
    chunks = [str(_admin_rows("SELECT id FROM chunk WHERE document_id = %s", (d["id"],))[0]["id"]) for d in docs]
    with store.neo(wait=5) as driver:
        for name, chunk in zip(("Halberd", "Halbert"), chunks):
            store.apply_entity(driver, {"name": name, "type": "Person", "attributes": {}, "chunk_id": chunk}, workspace_id=b.ws)
    question = str(uuid.uuid4())
    _admin(
        "INSERT INTO entity_conflict (id, workspace_id, name_a, type_a, name_b, type_b, similarity, chunk_id_a, quote_a,"
        " chunk_id_b, quote_b, sensitivity) VALUES (%s, %s, 'Halberd', 'Person', 'Halbert', 'Person', 0.9, %s,"
        " 'Halberd was there.', %s, 'Halbert was there.', 1)", (question, b.ws, *chunks),
    )
    return docs, question


@pytest.mark.parametrize("closed", [0, 1])
def test_a_name_approved_as_the_same_closes_with_the_document_that_holds_it(b, closed):
    """The link rests on one passage of the two. Resting on the open one, it told the closed name."""
    docs, question = _two_names(b)
    assert b.founder.post(f"/api/conflicts/{question}/approve").status_code == 200
    names = ("Halberd", "Halbert")
    assert all(n in _get(b.ws, 1).text for n in names)
    assert _raise(b.founder, docs[closed]["id"], CONFIDENTIAL).status_code == 200
    low, high = _get(b.ws, 1), _get(b.ws, 3)
    assert names[closed] not in low.text and names[1 - closed] in low.text
    assert [(r["type"], r["quote"]) for r in high.json()["relationships"]] == [("ALIAS_OF", f"{names[closed]} was there.")]


@pytest.mark.usefixtures("any_role_may_write")
def test_a_question_written_down_while_the_document_closed_is_not_shown(b):
    """The comparison of names had read the old level, and saved it a moment after."""
    docs, question = _two_names(b)
    assert _raise(b.founder, docs[0]["id"], CONFIDENTIAL).status_code == 200
    _admin("UPDATE entity_conflict SET sensitivity = 1 WHERE id = %s", (question,))
    assert [c["id"] for c in b.founder.get("/api/conflicts").json()] == [question]
    low = b.joins("investor")
    assert low.get("/api/conflicts").json() == []
    for action in ("approve", "reject"):
        assert low.post(f"/api/conflicts/{question}/{action}").status_code == 404


def test_it_is_never_opened_again(b):
    doc = _intake(b.founder, "Review", TEXT, INTERNAL)
    for level in (INTERNAL, INVESTOR):
        assert _raise(b.founder, doc["id"], level).status_code == 403
    assert _raise(b.founder, doc["id"], 4).status_code == 422  # not in use (#143)
    assert _raise(b.founder, doc["id"], CONFIDENTIAL, "  ").status_code == 422
    for table, key in (("document", "id"), ("chunk", "document_id")):
        with pytest.raises(psycopg.errors.RestrictViolation):
            _admin(f"UPDATE {table} SET sensitivity = 0 WHERE {key} = %s", (doc["id"],))
    assert _levels(b.ws) == {"Review": (2, [2], [2])}
    assert b.founder.get(f"/api/documents/{doc['id']}/level-history").json() == {"raised": [], "written_from": [], "withheld": 0}


def test_only_a_founder_or_an_admin_may(b):
    doc = _intake(b.founder, "Review", TEXT, INVESTOR)
    for role in ("exec", "director", "investor"):
        assert _raise(b.joins(role), doc["id"], INTERNAL).status_code == 403
    assert _raise(b.joins("admin"), str(uuid.uuid4()), INTERNAL).status_code == 404
    assert _levels(b.ws) == {"Review": (1, [1], [1])}
    assert _raise(b.joins("admin"), doc["id"], INTERNAL).status_code == 200


def test_a_graph_that_is_down_changes_nothing(b, monkeypatch):
    doc = _intake(b.founder, "Review", TEXT, INVESTOR)

    def down(*_a):
        raise ServiceUnavailable("down")

    with monkeypatch.context() as m:
        m.setattr(documents.graph.GraphGateway, "raise_chunk_level", down)
        answer = _raise(b.founder, doc["id"], CONFIDENTIAL)
        assert answer.status_code == 503 and "did not finish" in answer.text
    assert _levels(b.ws) == {"Review": (1, [1], [1])}
    assert _raise(b.founder, doc["id"], CONFIDENTIAL).status_code == 200


def test_a_version_filed_meanwhile_is_not_more_open(b, monkeypatch):
    """Its level was checked before the old one was closed."""
    doc = _intake(b.founder, "Review", TEXT, INVESTOR)
    intake = documents.intake_document

    def closed_first(**filed):
        documents.raise_level(doc["id"], 3, WHY, author_clearance=4, workspace_id=b.ws, actor_principal_id=b.me)
        return intake(**filed)

    monkeypatch.setattr(documents, "intake_document", closed_first)
    assert _supersede(b.founder, doc["id"], "Review 2", "Halberd pay is 190K.", INVESTOR).status_code == 409
    assert list(_levels(b.ws)) == ["Review"]


def test_what_was_written_from_it_is_named(b):
    doc = _intake(b.founder, "Review", TEXT, INVESTOR)
    meeting, open_one, same = (str(uuid.uuid4()) for _ in range(3))
    _admin("INSERT INTO meeting (id, workspace_id, title) VALUES (%s, %s, 'Board')", (meeting, b.ws))
    for decision, title, level in ((open_one, "Raise the pay", 0), (same, "Already closed", 3)):
        _admin("INSERT INTO decision (id, workspace_id, meeting_id, title, sensitivity) VALUES (%s, %s, %s, %s, %s)",
               (decision, b.ws, meeting, title, level))
        _admin("INSERT INTO decision_evidence (workspace_id, decision_id, document_id, quote, quote_start, quote_end)"
               " VALUES (%s, %s, %s, 'Halberd', 0, 7)", (b.ws, decision, doc["id"]))
    assert _raise(b.founder, doc["id"], CONFIDENTIAL).status_code == 200
    told = b.founder.get(f"/api/documents/{doc['id']}/level-history").json()
    assert told["written_from"] == [{"kind": "decision", "id": open_one, "title": "Raise the pay"}]
    assert told["withheld"] == 0


def test_what_was_written_from_a_newer_version_is_named_too(b):
    """Notes were corrected, and the work came from the corrected ones. Closing the first closes both."""
    one = _intake(b.founder, "Notes", "We hire Priya.", INVESTOR)
    two = _supersede(b.founder, one["id"], "Notes", "We hire Priya in March.", INVESTOR).json()
    meeting, decision, note, seat = (str(uuid.uuid4()) for _ in range(4))
    _admin("INSERT INTO meeting (id, workspace_id, title) VALUES (%s, %s, 'Board')", (meeting, b.ws))
    _admin("INSERT INTO decision (id, workspace_id, meeting_id, title) VALUES (%s, %s, %s, 'Hire')", (decision, b.ws, meeting))
    _admin("INSERT INTO decision_evidence (workspace_id, decision_id, document_id, quote, quote_start, quote_end, removed_at, removed_by)"
           " VALUES (%s, %s, %s, 'Priya', 8, 13, now(), %s)", (b.ws, decision, one["id"], b.me))  # taken back, so not named
    _admin("INSERT INTO board_member (id, workspace_id, full_name, role) VALUES (%s, %s, 'Sam', 'director')", (seat, b.ws))
    work = commitments.create_commitment(decision, "Send Priya the offer", seat, workspace_id=b.ws, clearance=4)
    _admin("INSERT INTO meeting_note (id, workspace_id, meeting_id, document_id, consent_note, consent_recorded_by, unread_chunk_ids)"
           " VALUES (%s, %s, %s, %s, 'Said so', %s, '{}')", (note, b.ws, meeting, two["id"], b.me))
    _admin("INSERT INTO note_suggestion (workspace_id, note_id, kind, suggested_text, quote, start_char, end_char, status,"
           " final_text, provider, model, prompt_version, decided_by, decided_at, result_id) VALUES (%s, %s, 'action',"
           " 'Send the offer', 'We hire Priya', 0, 13, 'approved', 'Send Priya the offer', 'x', 'x', 'x', %s, now(), %s)", (b.ws, note, b.me, work.id))
    assert _raise(b.founder, one["id"], CONFIDENTIAL).status_code == 200
    for doc in (one, two):
        told = b.founder.get(f"/api/documents/{doc['id']}/level-history").json()
        assert told["written_from"] == [{"kind": "commitment", "id": work.id, "title": "Send Priya the offer"}]
