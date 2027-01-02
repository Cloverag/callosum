"""A question holds no database connection while a model is asked.

Fast suite: the databases and the models are fakes. What is pinned is when a connection is out.
"""

import uuid
from contextlib import contextmanager

import pytest

from callosum import retrieve, store
from meridian.api import ask


@pytest.mark.parametrize("streamed", [False, True])
def test_no_connection_is_held_while_a_model_is_asked(monkeypatch, streamed):
    held, asked, workspaces, logged = [], [], [], []
    chunk = uuid.uuid4()
    row = {"id": chunk, "document_id": uuid.uuid4(), "title": "Minutes", "text": "Yes.", "head": "", "replaced": False,
           "score": 1.0, "near": 1, "said": None, "n": 2}

    class _Cursor:
        def fetchall(self):
            return [row]

        def fetchone(self):
            return row

    class _Conn:
        def execute(self, sql, params=None):
            logged.append(sql)

    @contextmanager
    def pg(workspace_id=None):
        workspaces.append(workspace_id)
        held.append(1)
        yield _Conn()
        held.pop()

    def read(workspace_id, *statements):
        workspaces.append(workspace_id)
        return [_Cursor() for _ in statements]

    def model(name, reply):
        def call(*_a, **_k):
            assert not held, f"a connection is held while {name} is asked"
            asked.append(name)
            return reply
        return call

    monkeypatch.setattr(store, "pg", pg)
    monkeypatch.setattr(store, "read", read)
    monkeypatch.setattr(store, "entity_names_for_chunks", lambda *_a, **_k: [])
    monkeypatch.setattr(ask, "shared_driver", lambda: None)
    monkeypatch.setattr(retrieve, "embed", model("embed", [[0.0] * 1024]))
    monkeypatch.setattr(retrieve, "structured", model("planner", retrieve.Plan(
        needs_graph=False, needs_vector=True, search_query="q")))
    monkeypatch.setattr(retrieve, "generate", model("writer", "Yes [1]."))
    who = retrieve.Principal(id=uuid.uuid4(), name="n", role="founder", clearance=2,
                             workspace_id=str(uuid.uuid4()))

    answer = ask._answer("Did we decide?", who, (lambda _line: None) if streamed else None)

    assert asked == ["embed", "planner", "embed", "writer"]
    assert answer.withheld == 2 and answer.text == "Yes [1]."
    assert set(workspaces) == {who.workspace_id}  # every take is for the caller's workspace
    assert any("INSERT INTO query_log" in sql for sql in logged)
