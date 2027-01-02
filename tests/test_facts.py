"""Facts read from documents reach the graph only when a cleared person approves each one.

The first test needs no database. The rest run deliberately:
``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_facts.py``.
"""

import json
import re
import uuid
from types import SimpleNamespace

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from neo4j.exceptions import ServiceUnavailable

from callosum import identity, store
from callosum.config import settings
from callosum.retrieve import Principal
from meridian import facts, graph
from meridian.api import conflicts as conflicts_api
from meridian.api import deps, errors
from meridian.api import facts as facts_api

#: In every restricted name, quote and title.
SECRET = "ZZQX"


def _client(ws: str, actor: str, role: str) -> TestClient:
    app = FastAPI()
    app.include_router(facts_api.router)
    app.include_router(conflicts_api.router)
    errors.install_exception_handlers(app)
    # The session member, so `current_principal` still applies the editor rule.
    app.dependency_overrides[deps.current_member] = lambda: Principal(
        id=uuid.UUID(actor), name=role, role=role, clearance=identity.ROLE_TO_CLEARANCE[role], workspace_id=ws)
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize("queue", ["facts", "conflicts"])
def test_a_graph_outage_is_a_503_and_approves_nothing(monkeypatch, queue):
    def down(wait):
        assert wait <= 2.0
        raise ServiceUnavailable("bolt://secret-host:7687")

    monkeypatch.setattr(store, "neo", down)
    monkeypatch.setattr(store, "pg", lambda *_: pytest.fail("reached Postgres"))
    response = _client(str(uuid.uuid4()), str(uuid.uuid4()), "founder").post(f"/api/{queue}/{uuid.uuid4()}/approve")
    assert response.status_code == 503 and re.search("Nothing was approved|this still waits", response.text) and "secret-host" not in response.text


# --- Against the real stores -------------------------------------------------


def _admin(sql: str, params: tuple = ()) -> list:
    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else []


@pytest.fixture
def b():
    """An open memo with two names and a relationship, and a restricted one with a name."""
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"facts-{ws[:8]}", ws))
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, 'founder', 4, true)",
        (actor, ws),
    )
    driver = store.neo(wait=5)
    store.ensure_constraints(driver)

    def document(title: str, sensitivity: int, *queued: dict) -> list[str]:
        doc, chunk = str(uuid.uuid4()), str(uuid.uuid4())
        _admin(
            "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
            " VALUES (%s, %s, %s, 'memo', %s, %s, %s)", (doc, ws, title, title, f"{ws}-{title}", sensitivity),
        )
        _admin(
            "INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity)"
            " VALUES (%s, %s, %s, 0, %s, 0, %s, %s)", (chunk, ws, doc, title, len(title), sensitivity),
        )
        store.upsert_chunk_node(driver, chunk_id=chunk, document_id=doc, ordinal=0, sensitivity=sensitivity, workspace_id=ws)
        return [
            str(_admin(
                "INSERT INTO proposed_change (workspace_id, document_id, chunk_id, kind, payload, quote)"
                " VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                (ws, doc, chunk, "add_relationship" if "target" in payload else "add_entity",
                 json.dumps(payload | {"chunk_id": chunk}), payload.get("quote")),
            )[0][0])
            for payload in queued
        ]

    edge, raj, rajesh = document(
        "Open memo", 1,
        {"source": "Raj Malhotra", "type": "ATTENDED", "target": "Raj Malhotraa", "quote": "Raj was there"},
        {"name": "Raj Malhotra", "type": "Person", "attributes": {"role": "CEO"}},
        {"name": "Raj Malhotraa", "type": "Person"},
    )
    [secret] = document(f"{SECRET} memo", 4, {"name": f"{SECRET} deal", "type": "Topic"})
    try:
        yield SimpleNamespace(
            document=document, ws=ws, actor=actor, edge=edge, raj=raj, rajesh=rajesh, secret=secret,
            founder=_client(ws, actor, "founder"), exec=_client(ws, actor, "exec"), director=_client(ws, actor, "director"),
        )
    finally:
        with driver.session() as session:
            session.run("MATCH (n {workspace_id: $ws}) DETACH DELETE n", ws=ws)
        driver.close()
        for table in ("audit_event", "entity_conflict", "node_version", "proposed_change", "chunk", "document", "membership"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))
        _admin("DELETE FROM principal WHERE id = %s", (actor,))


@pytest.mark.parametrize("text, words, line", [
    ("One. Ana Ito leads Harbor. Two.", "Ana Ito", "Ana Ito leads Harbor."),
    ("RAJ: Yes.\nPRIYA: Ask Ana Ito\nTOM: No.", "Ana Ito", "PRIYA: Ask Ana Ito"),
    ("Ana Ito", "Ana Ito", "Ana Ito"),
    ("It is $1.5M, says Ana Ito? No.", "Ana Ito", "It is $1.5M, says Ana Ito?"),
])
def test_a_name_comes_with_the_sentence_it_stands_in(text, words, line):
    start = text.index(words)
    assert facts._sentence(text, start, start + len(words)) == line


@pytest.mark.parametrize(("doc_type", "quote", "speaker"), [
    ("transcript", "We're not doing Model B.", "RAJ"),
    ("transcript", "RAJ: Hm. We're not doing Model B.", "RAJ"),
    ("memo", "We're not doing Model B.", None),
])
def test_a_quote_from_a_transcript_comes_with_the_label_it_stands_under(doc_type, quote, speaker):
    text = "PRIYA: We're not doing Model B.\n\nRAJ: Hm. We're not doing Model B."
    row = {
        "id": "f", "kind": "add_relationship", "quote": quote, "title": "T", "doc_type": doc_type,
        "document_id": "d", "created_at": None, "text": text, "quote_at": text.rindex(quote), "replaced": False,
        "payload": {"source": "Marcus", "type": "APPROVED", "target": "Reject Model B"},
    }
    assert facts._fact(row).speaker == speaker


@pytest.mark.integration
def test_the_queue_lists_names_first_and_counts_what_it_withholds(b):
    response = b.exec.get("/api/facts")
    body = response.json()
    assert [f["id"] for f in body["facts"]] == [b.raj, b.rajesh, b.edge]
    assert (body["total"], body["withheld"]) == (3, 1)
    assert body["by_document"] == {body["facts"][0]["document_id"]: 3}
    assert SECRET not in response.text and b.secret not in response.text
    # The passage is only the title, so the model's names are not in it; a quote always is.
    assert [f["in_text"] for f in body["facts"]] == [False, False, True]
    assert [f["line"] for f in body["facts"]] == [None, None, None]
    assert body["facts"][0]["attributes"] == {"role": "CEO"} and body["facts"][2]["quote"] == "Raj was there"
    assert (b.founder.get("/api/facts").json()["total"], b.founder.get("/api/facts").json()["withheld"]) == (4, 0)


@pytest.mark.integration
def test_an_approved_fact_is_in_the_graph_under_the_reviewers_name(b):
    early = b.exec.post(f"/api/facts/{b.edge}/approve")
    assert early.status_code == 409 and 'Approve "Raj Malhotra" and "Raj Malhotraa" first' in early.json()["error"]["detail"]
    for fact in (b.raj, b.rajesh, b.edge):
        assert b.exec.post(f"/api/facts/{fact}/approve").status_code == 204

    memory = graph.read_graph(workspace_id=b.ws, clearance=3)
    assert ({e.name for e in memory.entities}, len(memory.relationships)) == ({"Raj Malhotra", "Raj Malhotraa"}, 1)
    assert b.exec.get("/api/facts").json()["facts"] == []
    assert b.exec.post(f"/api/facts/{b.raj}/approve").status_code == 409
    assert {str(r[0]) for r in _admin(
        "SELECT reviewed_by FROM proposed_change WHERE workspace_id = %s AND status = 'approved'", (b.ws,))} == {b.actor}
    assert [r[0] for r in _admin("SELECT action FROM audit_event WHERE workspace_id = %s", (b.ws,))] == ["approved"] * 3
    # The look-alike names wait on the duplicates page without anybody running a command.
    [(duplicate,)] = _admin("SELECT id FROM entity_conflict WHERE workspace_id = %s", (b.ws,))

    # And approving one joins them.
    assert b.exec.post(f"/api/conflicts/{duplicate}/approve").status_code == 200
    joined = graph.read_graph(workspace_id=b.ws, clearance=3)
    assert "ALIAS_OF" in {r.type for r in joined.relationships}


@pytest.mark.integration
def test_a_rejected_fact_stays_on_file_and_out_of_the_graph(b):
    assert b.exec.post(f"/api/facts/{b.raj}/reject").status_code == 204
    assert b.exec.post(f"/api/facts/{b.raj}/approve").status_code == 409
    assert graph.read_graph(workspace_id=b.ws, clearance=4).entities == []
    [(status, by)] = _admin("SELECT status, reviewed_by FROM proposed_change WHERE id = %s", (b.raj,))
    assert (status, str(by)) == ("rejected", b.actor)

    # Its relationship can never be approved now, so the reviewer is not told to wait.
    stuck = b.exec.post(f"/api/facts/{b.edge}/approve")
    assert stuck.status_code == 409 and '"Raj Malhotra" was rejected' in stuck.json()["error"]["detail"]


@pytest.mark.integration
def test_only_a_cleared_editor_of_this_workspace_decides(b):
    for action in ("approve", "reject"):
        assert b.director.post(f"/api/facts/{b.raj}/{action}").status_code == 403
        assert b.exec.post(f"/api/facts/{b.secret}/{action}").status_code == 404
        with pytest.raises(facts.FactNotFound):
            getattr(facts, f"{action}_fact")(
                b.raj, clearance=4, workspace_id=str(uuid.uuid4()), actor_principal_id=b.actor)
    assert _admin("SELECT count(*) FROM proposed_change WHERE workspace_id = %s AND status = 'pending'", (b.ws,))[0][0] == 4


@pytest.mark.integration
def test_a_fact_whose_approval_broke_off_after_the_graph_cannot_be_called_rejected(b, monkeypatch):
    for name in (b.raj, b.rajesh):
        assert b.founder.post(f"/api/facts/{name}/approve").status_code == 204
    with monkeypatch.context() as broken:
        broken.setattr(facts.audit, "record_audit_event", lambda *a, **k: 1 / 0)
        assert b.founder.post(f"/api/facts/{b.edge}/approve").status_code == 500
    refused = b.founder.post(f"/api/facts/{b.edge}/reject")
    assert refused.status_code == 409 and "Approve it to finish" in refused.text
    assert b.founder.post(f"/api/facts/{b.edge}/approve").status_code == 204

    # Proposed twice from one passage, and one of them approved: the other may be turned down.
    chunk = _admin("SELECT payload FROM proposed_change WHERE id = %s", (b.raj,))[0][0]
    twin = _admin(
        "INSERT INTO proposed_change (workspace_id, document_id, chunk_id, kind, payload)"
        " SELECT workspace_id, document_id, chunk_id, kind, %s FROM proposed_change WHERE id = %s RETURNING id",
        (json.dumps(chunk), b.raj),
    )[0][0]
    assert b.founder.post(f"/api/facts/{twin}/reject").status_code == 204


@pytest.mark.integration
def test_a_shared_name_does_not_show_a_reader_the_hidden_thing_that_has_it(b):
    b.document("Hidden", 4, {"name": "Atlas", "type": "Organization"})
    b.document("Open", 0, {"name": "Atlas", "type": "Topic"}, {"name": "Sam", "type": "Person"},
               {"source": "Sam", "type": "OWNS", "target": "Atlas", "quote": "Sam owns Atlas"})
    waiting = [f["id"] for f in b.founder.get("/api/facts").json()["facts"] if f["document_title"] in ("Hidden", "Open")]
    for fact in waiting:
        assert b.founder.post(f"/api/facts/{fact}/approve").status_code == 204
    low = graph.read_graph(workspace_id=b.ws, clearance=0)
    assert {e.id for e in low.entities} == {"Topic:Atlas", "Person:Sam"}
    assert ([r.target for r in low.relationships], low.total_relationships, low.withheld_relationships) == (["Topic:Atlas"], 1, 1)
    assert {"Topic:Atlas", "Organization:Atlas"} <= {e.id for e in graph.read_graph(workspace_id=b.ws, clearance=4).entities}


@pytest.mark.integration
def test_a_fact_from_a_replaced_document_says_so(b):
    _admin("UPDATE document SET superseded_by_id = (SELECT id FROM document WHERE workspace_id = %s AND sensitivity = 4)"
           " WHERE workspace_id = %s AND sensitivity = 1", (b.ws, b.ws))
    assert {f["replaced"] for f in b.exec.get("/api/facts").json()["facts"]} == {True}


@pytest.mark.integration
def test_several_ticked_facts_are_approved_one_by_one_and_one_that_cannot_be_does_not_hold_the_others(b):
    """In any order: a relationship waits for its two names. Each has its own line in the trail."""
    [loose] = b.document("Other memo", 1, {"source": "Raj Malhotra", "type": "ATTENDED", "target": "Nobody Yet", "quote": "Other memo"})
    ticked = [b.edge, loose, b.rajesh, b.raj, b.secret]
    assert b.director.post("/api/facts/approve", json={"fact_ids": ticked}).status_code == 403
    assert b.exec.post("/api/facts/approve", json={"fact_ids": []}).status_code == 422

    got = b.exec.post("/api/facts/approve", json={"fact_ids": ticked})
    assert got.status_code == 200 and sorted(got.json()["approved"]) == sorted([b.edge, b.rajesh, b.raj])
    left = {r["id"]: r["why"] for r in got.json()["left"]}
    assert set(left) == {loose, b.secret} and "both names" in left[loose] and SECRET not in got.text
    assert len(graph.read_graph(workspace_id=b.ws, clearance=4).relationships) == 1
    assert _admin("SELECT count(*), count(DISTINCT aggregate_id) FROM audit_event WHERE workspace_id = %s AND action = 'approved'", (b.ws,)) == [(3, 3)]
    # Nothing but what was ticked.
    assert sorted(str(r[0]) for r in _admin("SELECT id FROM proposed_change WHERE workspace_id = %s AND status = 'pending'", (b.ws,))) == sorted([loose, b.secret])


@pytest.mark.integration
def test_a_name_with_two_types_says_so_and_never_names_a_hidden_one(b):
    """The engine finds things by name alone, so a statement about the name would be written to both."""
    plan, topic = b.document("Plan", 1, {"name": "Kestrel", "type": "Decision"}, {"name": "Kestrel", "type": "Topic"})
    [again] = b.document("Later", 1, {"name": "Kestrel", "type": "Topic"})
    [hidden] = b.document("Hidden", 4, {"name": "Kestrel", "type": "Organisation"})

    def twins(client, fact=plan):
        [found] = [f for f in client.get("/api/facts").json()["facts"] if f["id"] == fact]
        return found["twins"]

    topics = {"type": "Topic", "waiting": sorted([topic, again]), "approved": False}
    assert twins(b.exec) == [topics]
    assert twins(b.exec, topic) == [{"type": "Decision", "waiting": [plan], "approved": False}]
    assert twins(b.founder) == [{"type": "Organisation", "waiting": [hidden], "approved": False}, topics]
    assert twins(b.exec, b.raj) == [] and twins(b.exec, b.edge) == []

    # Kept as a topic somewhere: the other one is told that the memory has it.
    assert b.exec.post(f"/api/facts/{again}/approve").status_code == 204
    assert twins(b.exec) == [{"type": "Topic", "waiting": [topic], "approved": True}]
    assert b.exec.post(f"/api/facts/{topic}/reject").status_code == 204
    assert twins(b.exec) == [{"type": "Topic", "waiting": [], "approved": True}]


@pytest.mark.integration
def test_a_graph_that_goes_down_halfway_keeps_what_was_approved_and_says_what_was_not(b, monkeypatch):
    approve, calls = facts.store.approve, []

    def breaks(*args, **kw):
        calls.append(1)
        if len(calls) > 1:
            raise ServiceUnavailable("gone")
        return approve(*args, **kw)

    monkeypatch.setattr(facts.store, "approve", breaks)
    got = b.exec.post("/api/facts/approve", json={"fact_ids": [b.raj, b.rajesh, b.edge]})
    assert got.status_code == 200 and got.json()["approved"] == [b.raj]
    assert {n["id"] for n in got.json()["left"]} == {b.rajesh, b.edge} and len(calls) == 2
    assert {f["id"] for f in b.exec.get("/api/facts").json()["facts"]} == {b.rajesh, b.edge}


def test_names_are_compared_once_at_a_time_and_once_more_for_what_came_meanwhile(monkeypatch):
    from contextlib import nullcontext

    runs, more = [], [3]

    def compare(_conn, _driver, workspace_id):
        runs.append(workspace_id)
        if workspace_id == "w" and len(runs) == 1:
            for _ in range(more[0]):
                facts.scan_for_duplicates("w")  # approved while the first is running
            facts.scan_for_duplicates("other")
            raise RuntimeError("and a failure does not stop the next")

    monkeypatch.setattr(facts.store, "neo", lambda wait: nullcontext())
    monkeypatch.setattr(facts.store, "pg", lambda ws: nullcontext())
    monkeypatch.setattr(facts.conflicts, "detect_conflicts", compare)
    facts.scan_for_duplicates("w")
    assert runs == ["w", "other", "w"] and facts._scans == {}
