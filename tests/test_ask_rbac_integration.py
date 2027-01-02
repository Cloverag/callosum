"""`POST /api/ask` never lets a confidential link of a chain reach the reader, or the model (P6 exit).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.

The stores are real; the model is replaced by one that repeats everything it was shown. What
the model never receives it cannot repeat, so this holds whatever model is configured.
`test_graph_rbac_integration.py` covers the graph page, which walks the graph with other code.
"""

import json
import os
import uuid
from types import SimpleNamespace

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum import retrieve, store
from callosum.config import settings
from callosum.ontology import EntityType, RelationType
from meridian.api import ask as ask_api
from meridian.api import deps, errors

pytestmark = pytest.mark.integration

#: In every name, quote, title and passage a low-clearance reader must never receive.
SECRET = "ZZQX"
VECTOR = [1.0] + [0.0] * 1023


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


@pytest.fixture
def scene(monkeypatch):
    """Two chains from Priya. One turns confidential at its second link, one starts so."""
    ws = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"ask-{ws[:8]}", ws))
    driver = store.neo(wait=5)
    store.ensure_constraints(driver)

    def chunk(text: str, sensitivity: int) -> str:
        doc, part = str(uuid.uuid4()), str(uuid.uuid4())
        _admin(
            "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
            " VALUES (%s, %s, %s, 'memo', %s, %s, %s)", (doc, ws, text, text, f"{ws}-{text}", sensitivity),
        )
        _admin(
            "INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char,"
            " sensitivity, embedding) VALUES (%s, %s, %s, 0, %s, 0, %s, %s, %s::vector)",
            (part, ws, doc, text, len(text), sensitivity, str(VECTOR)),
        )
        store.upsert_chunk_node(driver, chunk_id=part, document_id=doc, ordinal=0, sensitivity=sensitivity, workspace_id=ws)
        return part

    open_part, secret_part = chunk("Open minutes", 1), chunk(f"{SECRET} terms", 3)
    for name, kind, part in (
        ("Priya", EntityType.PERSON, open_part), ("Budget", EntityType.TOPIC, open_part),
        ("Hiring", EntityType.TOPIC, open_part), ("Carol", EntityType.PERSON, open_part),
        (f"{SECRET} deal", EntityType.DECISION, secret_part),
    ):
        store.apply_entity(driver, {"name": name, "type": kind.value, "attributes": {}, "chunk_id": part}, workspace_id=ws)
    for source, relation, target, quote, part in (
        ("Priya", RelationType.OWNS, "Budget", "Priya owns the budget", open_part),
        ("Budget", RelationType.ABOUT, f"{SECRET} deal", f"{SECRET} is in the budget", secret_part),
        ("Priya", RelationType.OPPOSED, "Hiring", f"{SECRET} freezes hiring", secret_part),
        ("Hiring", RelationType.ABOUT, "Carol", "Carol runs hiring", open_part),
    ):
        store.apply_relationship(
            driver, {"source": source, "type": relation.value, "target": target, "quote": quote, "chunk_id": part}, workspace_id=ws,
        )

    shown: list[str] = []

    def planner(system, question, _output, temperature=None):
        shown.append(system)
        return retrieve.Plan(entities=["Priya"], needs_graph=True, needs_vector=True, search_query=question)

    def repeat(system, prompt, temperature=None, on_text=None):
        shown.append(prompt)
        said = prompt.replace("_SOURCE_", " ")  # with the fences in it, the reply would be refused
        for i in range(0, len(said) if on_text else 0, 7):
            on_text(said[i:i + 7])
        return said

    monkeypatch.setattr(retrieve, "embed", lambda *_a, **_k: [VECTOR])
    monkeypatch.setattr(retrieve, "structured", planner)
    monkeypatch.setattr(retrieve, "generate", repeat)

    def ask(clearance: int, live: bool = False) -> SimpleNamespace:
        app = FastAPI()
        app.include_router(ask_api.router)
        errors.install_exception_handlers(app)
        app.dependency_overrides[deps.current_member] = lambda: retrieve.Principal(
            id=None, name="reader", role="reader", clearance=clearance, workspace_id=ws)
        shown.clear()
        response = TestClient(app).post(
            "/api/ask", json={"question": "What does Priya own?"}, headers={"Accept": ask_api.LINES if live else "*/*"})
        assert response.status_code == 200, response.text
        body = json.loads(response.text.splitlines()[-1]) if live else response.json()
        return SimpleNamespace(raw=response.text, body=body, shown="\n".join(shown))

    try:
        yield ask
    finally:
        with driver.session() as session:
            session.run("MATCH (n) WHERE n.workspace_id = $ws DETACH DELETE n", ws=ws).consume()
        driver.close()
        for table in ("query_log", "chunk", "document"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))


@pytest.mark.parametrize("live", [False, True])
def test_a_confidential_link_reaches_neither_the_reader_nor_the_model(scene, live):
    low = scene(1, live)
    assert "Priya owns the budget" in low.body["text"], "the reply was refused, so this would prove nothing"
    assert SECRET not in low.raw and SECRET not in low.shown  # `raw` holds every step told on the way
    # The open first link is still answered; nothing past a confidential one is, in either order.
    assert low.body["graph_facts"] == ['Priya —OWNS→ Budget  (evidence: "Priya owns the budget")']
    assert [e["document_title"] for e in low.body["evidence"]] == ["Open minutes"]
    assert all(e["document_id"] for e in low.body["evidence"])  # so that it can be opened
    assert low.body["withheld"] == 1


def test_a_cleared_reader_gets_both_chains(scene):
    """Without this, an answer that never walked the graph would pass the test above."""
    facts = scene(3).body["graph_facts"]
    chains = [f for f in facts if f.startswith("path: ")]
    assert any("Budget" in c and f"{SECRET} deal" in c for c in chains)
    assert any("Hiring" in c and "Carol" in c for c in chains)
    assert any("freezes hiring" in f for f in facts)


def test_an_answer_read_live_is_written_to_the_query_log(scene):
    text = scene(1, live=True).body["text"]
    with psycopg.connect(settings().postgres_dsn) as conn:
        kept = conn.execute("SELECT answer FROM query_log WHERE question = 'What does Priya own?'"
                            " ORDER BY created_at DESC LIMIT 1").fetchone()
    assert kept and "Priya owns the budget" in kept[0] and "Priya owns the budget" in text


def test_a_source_that_was_replaced_is_marked(scene):
    assert [e["replaced"] for e in scene(1).body["evidence"]] == [False]
    # The minutes were corrected by the confidential terms: said, without naming them.
    _admin(
        "UPDATE document SET superseded_by_id = (SELECT id FROM document n WHERE n.workspace_id = document.workspace_id"
        " AND n.sensitivity = 3) WHERE title = 'Open minutes' AND sensitivity = 1")
    low = scene(1)
    assert [e["replaced"] for e in low.body["evidence"]] == [True] and SECRET not in low.raw
