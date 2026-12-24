"""An edit to a decision or commitment keeps who, when, why and the old words (P6-C, FR-LIVE-04).

The tests above the divider need no database. The rest run deliberately:
``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_corrections.py``.
"""

from __future__ import annotations

import importlib
import uuid
from datetime import date
from types import SimpleNamespace

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum import store
from callosum.config import settings
from callosum.retrieve import Principal
from meridian import board_members, commitments, corrections, decisions, meetings
from meridian.api import deps, errors


def _client(ws: str, actor: str, clearance: int = 4) -> TestClient:
    app = FastAPI()
    for name in ("decisions", "commitments"):
        app.include_router(importlib.import_module(f"meridian.api.{name}").router)
    errors.install_exception_handlers(app)
    who = Principal(id=uuid.UUID(actor), name="Raj", role="founder", clearance=clearance, workspace_id=ws)
    app.dependency_overrides[deps.current_principal] = lambda: who
    return TestClient(app)


def test_only_what_moved_is_a_correction():
    before = {"title": "A", "due_date": date(2026, 1, 1), "detail": None}
    after = {"title": "A", "due_date": date(2026, 2, 1), "detail": "New"}
    assert corrections.differences(before, after, ["title", "due_date", "detail"]) == {
        "due_date": {"from": "2026-01-01", "to": "2026-02-01"},
        "detail": {"from": None, "to": "New"},
    }
    assert corrections.differences(before, after, ["title"]) == {}


@pytest.mark.parametrize("name", ["decisions", "commitments"])
@pytest.mark.parametrize("reason", [None, "", "   "])
def test_an_edit_that_gives_no_reason_is_refused_before_the_database(monkeypatch, name, reason):
    monkeypatch.setattr(store, "pg", lambda *_a: pytest.fail("reached the database"))
    body = {"expected_version": 1, "title": "x"} | ({} if reason is None else {"reason": reason})
    client = _client(str(uuid.uuid4()), str(uuid.uuid4()))
    assert client.patch(f"/api/{name}/{uuid.uuid4()}", json=body).status_code == 422


# --- Against a real Postgres -------------------------------------------------


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


@pytest.fixture
def b():
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"corr-{ws[:8]}", ws))
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, 'founder', 4, true)",
        (actor, ws),
    )
    meeting = meetings.create_meeting("Q4", workspace_id=ws).id
    sam, pat = (board_members.create_member(n, "director", workspace_id=ws).id for n in ("Sam Roy", "Pat Lee"))
    dec = decisions.create_decision(meeting, "Launch in Match", rationale="Cheaper", workspace_id=ws).id
    com = commitments.create_commitment(dec, "Book it", sam, due_date=date(2026, 1, 1), workspace_id=ws).id
    yield SimpleNamespace(ws=ws, actor=actor, meeting=meeting, sam=sam, pat=pat, dec=dec, com=com, http=_client(ws, actor))
    for table in ("audit_event", "commitment", "decision", "board_member", "meeting", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))
    _admin("DELETE FROM principal WHERE id = %s", (actor,))


def _patch(b, url, version, **body):
    return b.http.patch(url, json={"expected_version": version, "reason": " Typo ", **body})


@pytest.mark.integration
def test_a_decision_keeps_every_correction_in_order(b):
    url = f"/api/decisions/{b.dec}"
    assert b.http.get(f"{url}/history").json() == {"source": None, "corrections": []}
    # The rationale is sent but did not move, so it is not claimed as a change.
    assert _patch(b, url, 1, title="Launch in March", rationale="Cheaper").status_code == 200
    assert _patch(b, url, 2, rationale=None).status_code == 200
    first, second = b.http.get(f"{url}/history").json()["corrections"]
    assert first["changes"] == {"title": {"from": "Launch in Match", "to": "Launch in March"}}
    assert second["changes"] == {"rationale": {"from": "Cheaper", "to": None}}
    assert (first["reason"], first["corrected_by"]) == ("Typo", "Raj")
    assert first["corrected_at"] < second["corrected_at"]


@pytest.mark.integration
def test_a_commitment_keeps_the_old_owner_and_date(b):
    url = f"/api/commitments/{b.com}"
    assert _patch(b, url, 1, owner_board_member_id=b.pat, due_date="2026-02-01").status_code == 200
    [only] = b.http.get(f"{url}/history").json()["corrections"]
    assert only["changes"] == {
        "due_date": {"from": "2026-01-01", "to": "2026-02-01"},
        "owner_board_member_id": {"from": b.sam, "to": b.pat},
    }


@pytest.mark.integration
def test_a_refused_edit_leaves_no_correction_and_no_change(b):
    url = f"/api/decisions/{b.dec}"
    assert _patch(b, url, 1, title="Launch in Match").status_code == 422  # nothing moved
    assert _patch(b, url, 9, title="x").status_code == 409  # stale
    decisions.transition_decision_status(b.dec, "approved", expected_version=1, workspace_id=b.ws)
    assert _patch(b, url, 2, title="x").status_code == 409  # approved: superseded, never edited
    assert b.http.get(f"{url}/history").json()["corrections"] == []
    now = decisions.get_decision(b.dec, workspace_id=b.ws)
    assert (now.title, now.version) == ("Launch in Match", 2)


@pytest.mark.integration
def test_history_is_as_private_as_its_record(b):
    hidden = decisions.create_decision(b.meeting, "Buy Halberd", sensitivity=3, workspace_id=b.ws).id
    action = commitments.create_commitment(hidden, "Call Halberd", b.sam, workspace_id=b.ws, clearance=4).id
    for url in (f"/api/decisions/{hidden}", f"/api/commitments/{action}"):
        assert _patch(b, url, 1, title="Buy Halberd Ltd").status_code == 200
        assert "Halberd" in b.http.get(f"{url}/history").text
        low = _client(b.ws, b.actor, clearance=2).get(f"{url}/history")
        assert low.status_code == 404 and "Halberd" not in low.text


@pytest.mark.integration
def test_the_product_cannot_rewrite_or_delete_a_correction(b):
    assert _patch(b, f"/api/decisions/{b.dec}", 1, title="Launch in March").status_code == 200
    for sql in ("UPDATE record_correction SET reason = 'x'", "DELETE FROM record_correction"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with store.pg(b.ws) as conn:
                conn.execute(sql)


@pytest.mark.integration
def test_another_workspace_sees_no_corrections(b):
    assert _patch(b, f"/api/decisions/{b.dec}", 1, title="Launch in March").status_code == 200
    with store.pg(str(uuid.uuid4())) as conn:
        assert conn.execute("SELECT count(*) AS n FROM record_correction").fetchone()["n"] == 0
