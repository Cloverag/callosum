"""Live-store proof that `GET /api/graph` gives a caller only what they may read (#100).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.

Every assertion about a leak is made on the raw response body, so a field added later is
covered without editing this file. All data lives in a workspace made for the test.
"""

import os
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum import store
from callosum.config import settings
from callosum.ontology import EntityType, RelationType
from callosum.retrieve import Principal
from meridian import graph as domain
from meridian.api import deps, errors
from meridian.api import graph as graph_api

pytestmark = pytest.mark.integration

#: In every name, quote, title and attribute a low-clearance caller must never receive.
SECRET = "ZZQX"
VECTOR = [1.0] + [0.0] * 1023


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


def _get(ws: str, clearance: int):
    app = FastAPI()
    app.include_router(graph_api.router)
    errors.install_exception_handlers(app)
    app.dependency_overrides[deps.current_principal] = lambda: Principal(
        id=None, name="reader", role="reader", clearance=clearance, workspace_id=ws)
    response = TestClient(app).get("/api/graph")
    assert response.status_code == 200, response.text
    return response


@pytest.fixture
def scene():
    """Alice and Carol are open. The decision that joins them, and its edges, are not."""
    ws, other_ws = str(uuid.uuid4()), str(uuid.uuid4())
    for w in (ws, other_ws):
        _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (w, f"graph-{w[:8]}", w))
    driver = store.neo(wait=5)
    store.ensure_constraints(driver)

    def document(title: str, sensitivity: int) -> tuple[str, str]:
        doc, chunk = str(uuid.uuid4()), str(uuid.uuid4())
        with store.pg(ws) as conn:
            conn.execute(
                "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
                " VALUES (%s, %s, %s, 'memo', %s, %s, %s)",
                (doc, ws, title, title, f"{ws}-{title}", sensitivity),
            )
            conn.execute(
                "INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char,"
                " sensitivity, embedding) VALUES (%s, %s, %s, 0, %s, 0, %s, %s, %s)",
                (chunk, ws, doc, title, len(title), sensitivity, VECTOR),
            )
        store.upsert_chunk_node(driver, chunk_id=chunk, document_id=doc, ordinal=0,
                                sensitivity=sensitivity, workspace_id=ws)
        return doc, chunk

    def entity(name: str, kind: EntityType, chunk: str, **attributes: str) -> None:
        store.apply_entity(driver, {"name": name, "type": kind.value, "attributes": attributes,
                                    "chunk_id": chunk}, workspace_id=ws)

    def edge(source: str, relation: RelationType, target: str, quote: str, chunk: str) -> None:
        store.apply_relationship(driver, {"source": source, "type": relation.value, "target": target,
                                          "quote": quote, "chunk_id": chunk}, workspace_id=ws)

    open_doc, open_chunk = document("Open minutes", 1)
    secret_doc, secret_chunk = document(f"{SECRET} termination terms", 3)
    nowhere = str(uuid.uuid4())  # a chunk id that no chunk has

    entity("Alice", EntityType.PERSON, open_chunk)
    # The same person, described again by the restricted document.
    entity("Alice", EntityType.PERSON, secret_chunk, role=f"{SECRET} leaving in March")
    entity("Carol", EntityType.PERSON, open_chunk)
    entity("Board 9", EntityType.MEETING, open_chunk)
    entity("Edge only", EntityType.TOPIC, nowhere)
    entity(f"{SECRET} deal", EntityType.DECISION, secret_chunk)
    entity(f"{SECRET} orphan", EntityType.TOPIC, nowhere)

    edge("Alice", RelationType.ATTENDED, "Board 9", "Alice was present", open_chunk)
    edge("Alice", RelationType.OWNS, "Edge only", "Alice owns it", open_chunk)
    # The chain Alice -> deal -> Carol, both hops restricted.
    edge("Alice", RelationType.APPROVED, f"{SECRET} deal", f"{SECRET} approved", secret_chunk)
    edge(f"{SECRET} deal", RelationType.ABOUT, "Carol", f"{SECRET} severance", secret_chunk)
    # Two open entities joined by a restricted sentence.
    edge("Carol", RelationType.ATTENDED, "Board 9", f"{SECRET} pay is 185K", secret_chunk)
    # Another name for her, in the restricted document. It is no second thing, so nobody is told that one is withheld.
    entity(f"{SECRET} A.", EntityType.PERSON, secret_chunk)
    edge(f"{SECRET} A.", RelationType.ALIAS_OF, "Alice", f"{SECRET} A. signed", secret_chunk)
    # No provenance: an unknown chunk, and no chunk at all.
    edge("Carol", RelationType.OWNS, "Board 9", f"{SECRET} unknown chunk", nowhere)
    with driver.session() as session:
        session.run(
            "MATCH (a:Entity {name: 'Carol', workspace_id: $ws}), (b:Entity {name: 'Board 9', workspace_id: $ws})"
            " CREATE (a)-[:OPPOSED {quote: $quote}]->(b)",
            ws=ws, quote=f"{SECRET} no chunk",
        ).consume()

    try:
        yield {"ws": ws, "other_ws": other_ws, "open_chunk": open_chunk,
               "secret_ids": (secret_doc, secret_chunk), "open_doc": open_doc}
    finally:
        with driver.session() as session:
            session.run("MATCH (n) WHERE n.workspace_id = $ws DETACH DELETE n", ws=ws).consume()
        driver.close()
        for table in ("chunk", "document"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
        for w in (ws, other_ws):
            _admin("DELETE FROM workspace WHERE id = %s", (w,))


def test_a_low_clearance_caller_never_receives_restricted_content(scene):
    response = _get(scene["ws"], 1)
    for needle in (SECRET, *scene["secret_ids"]):
        assert needle not in response.text

    body = response.json()
    assert {e["name"] for e in body["entities"]} == {"Alice", "Carol", "Board 9", "Edge only"}
    assert {(r["source"], r["type"], r["target"]) for r in body["relationships"]} == {
        ("Person:Alice", "ATTENDED", "Meeting:Board 9"),
        ("Person:Alice", "OWNS", "Topic:Edge only"),
    }
    assert body["documents"] == [{"id": scene["open_doc"], "title": "Open minutes"}]


def test_the_withheld_counts_are_exact(scene):
    low = _get(scene["ws"], 1).json()
    # The deal and the orphan; the three restricted edges and the two with no source.
    assert (low["withheld_entities"], low["withheld_relationships"]) == (2, 5)
    assert (low["total_entities"], low["total_relationships"], low["truncated"]) == (4, 2, False)


def test_a_cleared_caller_gets_it_but_never_an_unattributable_fact(scene):
    """The other half: without this, a query that returns nothing would pass above."""
    body = _get(scene["ws"], 3).json()
    assert f"{SECRET} deal" in {e["name"] for e in body["entities"]}
    quotes = {r["quote"] for r in body["relationships"]}
    assert {f"{SECRET} approved", f"{SECRET} severance", f"{SECRET} pay is 185K"} <= quotes
    assert f"{SECRET} termination terms" in {d["title"] for d in body["documents"]}
    assert not quotes & {f"{SECRET} unknown chunk", f"{SECRET} no chunk"}
    # An attribute has no recorded source, so not even a cleared caller is shown one.
    assert "leaving in March" not in str(body)
    assert (body["withheld_entities"], body["withheld_relationships"]) == (1, 2)


def test_another_workspace_sees_nothing_and_is_told_nothing(scene):
    body = _get(scene["other_ws"], 4).json()
    assert body == {"documents": [], "entities": [], "relationships": [], "total_entities": 0,
                    "total_relationships": 0, "withheld_entities": 0, "withheld_relationships": 0,
                    "truncated": False}


def test_postgres_can_only_narrow_what_neo4j_allows(scene):
    """The two stores disagree about the open chunk: the stricter answer wins."""
    _admin("UPDATE chunk SET sensitivity = 3 WHERE id = %s", (scene["open_chunk"],))
    response = _get(scene["ws"], 1)
    body = response.json()
    assert body["entities"] == body["relationships"] == body["documents"] == []
    assert "Alice" not in response.text
    assert (body["withheld_entities"], body["withheld_relationships"]) == (6, 7)


def test_a_capped_graph_keeps_the_best_connected_and_says_it_was_cut(scene, monkeypatch):
    monkeypatch.setattr(domain, "MAX_ENTITIES", 1)
    first, second = _get(scene["ws"], 1), _get(scene["ws"], 1)
    assert first.text == second.text
    body = first.json()
    assert [e["name"] for e in body["entities"]] == ["Alice"] and body["relationships"] == []
    assert body["truncated"] is True and body["total_entities"] == 4
    assert body["withheld_entities"] == 2
