"""`GET /api/graph` without a database: the wiring, the counts and the outage answer.

The Cypher itself runs only in `test_graph_rbac_integration.py`.
"""

import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from neo4j.exceptions import ServiceUnavailable

from callosum import retrieve, store
from callosum.graph import GraphContext, GraphGateway
from callosum.retrieve import Principal
from meridian import graph as domain
from meridian.api import deps
from meridian.api.main import app

WS = "000000aa-0000-0000-0000-0000000000aa"
OLD, NEW, GONE = (str(uuid.uuid4()) for _ in range(3))


class _Result:
    def __init__(self, data):
        self._data = data

    def single(self):
        return self

    def data(self):
        return self._data


class _Driver:
    """Answers the gateway's queries, [entities, edges], and records what they were given."""

    def __init__(self, *answers):
        self.answers, self.calls = list(answers), []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def session(self):
        return self

    def run(self, cypher, **params):
        self.calls.append((cypher, params))
        # By the query, not by turn: the two are sent at once. A copy, as the gateway rewrites the rows.
        return _Result(dict(self.answers["-[r]->" in cypher]))


def _entity(name, *chunk_ids):
    return [f"Person:{name}", name, "Person", list(chunk_ids)]


def _edge(source, target, chunk_id):
    return [f"Person:{source}", "SUPPORTED", f"Person:{target}", f"{source} backs {target}", chunk_id]


ENTITIES = {"readable": 3, "withheld": 2,
            "rows": [_entity("Bo", NEW), _entity("Al", NEW, OLD), _entity("Cy", GONE)]}
EDGES = {"readable": 2, "withheld": 4, "rows": [_edge("Al", "Bo", NEW), _edge("Al", "Cy", GONE)]}


@pytest.fixture
def client():
    app.dependency_overrides[deps.current_principal] = lambda: Principal(
        id=uuid.uuid4(), name="Low", role="investor", clearance=1, workspace_id=WS)
    app.dependency_overrides[deps.current_member] = app.dependency_overrides[deps.current_principal]
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


@pytest.fixture
def stores(monkeypatch):
    """Neo4j returns the rows above; Postgres will name every source except GONE's."""
    driver = _Driver(dict(ENTITIES), dict(EDGES))
    seen = {}

    def source(chunk, title, day):
        return {"id": uuid.UUID(chunk), "ordinal": 0, "document_id": uuid.uuid5(uuid.NAMESPACE_DNS, title),
                "title": title, "ingested_at": datetime(2026, 1, day, tzinfo=timezone.utc)}

    class _Conn:
        def execute(self, sql, params):
            seen["sql_params"] = params
            return self

        def fetchall(self):
            return [source(NEW, "Second", 2), source(OLD, "First", 1)]

    @contextmanager
    def pg(workspace_id):
        seen["pg_workspace"] = workspace_id
        yield _Conn()

    def neo(wait):
        seen["wait"] = wait
        return driver

    def read(workspace_id, statement):
        with pg(workspace_id) as conn:
            return [conn.execute(*statement)]

    monkeypatch.setattr(store, "neo", neo)
    monkeypatch.setattr(store, "read", read)
    seen["driver"] = driver
    return seen


def test_scope_and_clearance_come_from_the_session(client, stores):
    assert client.get("/api/graph?clearance=4&workspace_id=other").status_code == 200
    for cypher, params in stores["driver"].calls:
        assert (params["workspace_id"], params["clearance"]) == (WS, 1)
        assert "$workspace_id" in cypher and "<= $clearance" in cypher
    assert stores["pg_workspace"] == WS
    assert stores["sql_params"][1:] == (1, 1)
    assert stores["wait"] <= 2.0


def test_a_source_postgres_will_not_name_is_withheld_and_counted(client, stores):
    response = client.get("/api/graph")
    body = response.json()
    assert [e["name"] for e in body["entities"]] == ["Al", "Bo"]
    assert [(r["id"], r["source"], r["target"]) for r in body["relationships"]] == [("r0", "Person:Al", "Person:Bo")]
    assert "Cy" not in response.text and GONE not in response.text
    assert (body["withheld_entities"], body["withheld_relationships"]) == (3, 5)
    assert (body["total_entities"], body["total_relationships"], body["truncated"]) == (2, 1, False)


def test_documents_are_in_ingestion_order_and_an_entity_credits_the_earliest(client, stores):
    body = client.get("/api/graph").json()
    assert [d["title"] for d in body["documents"]] == ["First", "Second"]
    assert body["entities"][0]["document_id"] == body["documents"][0]["id"]


def test_a_capped_response_says_so(client, stores):
    stores["driver"].answers = [{**ENTITIES, "readable": 900}, dict(EDGES)]
    body = client.get("/api/graph").json()
    assert body["truncated"] is True and body["total_entities"] == 899
    # The cap cut some entities, so the edges are asked again between the ones that were kept.
    asked = [params["ids"] for cypher, params in stores["driver"].calls if "-[r]->" in cypher]
    assert asked[0] is None and sorted(asked[1]) == ["Person:Al", "Person:Bo", "Person:Cy"]


def test_an_empty_graph_is_an_answer(client, stores):
    empty = {"readable": 0, "withheld": 0, "rows": []}
    stores["driver"].answers = [empty, empty]
    body = client.get("/api/graph").json()
    assert body["entities"] == [] and body["truncated"] is False


@pytest.mark.parametrize("failure", [ServiceUnavailable("bolt://secret-host:7687"), ConnectionResetError("x")])
def test_a_graph_outage_is_a_503_that_says_nothing_about_the_host(client, monkeypatch, failure):
    def down(wait):
        raise failure

    monkeypatch.setattr(store, "neo", down)
    response = client.get("/api/graph")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "service_unavailable"
    assert "secret-host" not in response.text


def test_no_session_means_no_graph():
    assert TestClient(app, raise_server_exceptions=False).get("/api/graph").status_code in (401, 503)


def test_no_workspace_is_refused_rather_than_defaulted():
    from meridian.tenancy import WorkspaceRequired

    with pytest.raises(WorkspaceRequired):
        domain.read_graph(workspace_id="", clearance=4)


def test_the_gateway_returns_no_entity_attributes():
    """An attribute has no recorded source chunk, so it cannot be cleared for a reader."""
    driver = _Driver({**ENTITIES}, {**EDGES})
    GraphGateway(driver).readable_graph(GraphContext(WS), 1, max_entities=5, max_relationships=5)
    for cypher, _ in driver.calls:
        assert "properties(" not in cypher and "{.*" not in cypher


@pytest.mark.parametrize(
    "text,facts,abstained",
    [("Raj approved it.", ["Raj —APPROVED→ X"], False),
     (retrieve.ABSTENTION_TEXT, ["Raj —APPROVED→ X"], True),
     ("Boards usually approve this.", [], True)],
)
def test_an_answer_with_no_source_is_an_abstention(client, stores, monkeypatch, text, facts, abstained):
    monkeypatch.setattr(retrieve, "ask", lambda *_, **_k: retrieve.Answer(
        text=text, evidence=[], graph_facts=facts, withheld=2, latency_ms=1))
    body = client.post("/api/ask", json={"question": "Who approved X?"}).json()
    assert body["abstained"] is abstained and body["withheld"] == 2
    assert (body["text"] == text) is bool(facts)
