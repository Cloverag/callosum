"""My own work that needs a look, and what a commitment says about its decision, notes and sends (P8).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_my_commitments.py``.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum.retrieve import Principal
from meridian import board_members, commitments
from meridian.api import commitments as commitments_api
from meridian.api import deps, errors

from tests.test_decision_record import _admin, _move, _new, b as board  # noqa: F401  (also skips when ungated)

pytestmark = pytest.mark.integration

TODAY = "2027-03-10"


@pytest.fixture
def b(board):
    board.mine = board_members.create_member("Raj", "director", workspace_id=board.ws, principal_id=board.actor).id
    yield board
    for table in ("delivery", "decision_no_work", "commitment_update"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (board.ws,))


def _client(b, clearance: int = 4) -> TestClient:
    app = FastAPI()
    app.include_router(commitments_api.router)
    errors.install_exception_handlers(app)
    who = Principal(id=uuid.UUID(b.actor), name="Raj", role="founder", clearance=clearance, workspace_id=b.ws)
    app.dependency_overrides[deps.current_principal] = app.dependency_overrides[deps.current_voter] = lambda: who
    return TestClient(app)


def _add(b, d, title, due=None, owner=None):
    return commitments.create_commitment(d.id, title, owner or b.mine, due_date=due, workspace_id=b.ws, clearance=4)


def _mine(http) -> dict[str, list[str]]:
    got = http.get("/api/commitments/mine", params={"today": TODAY}).json()
    return {c["title"]: c["reasons"] for c in got["items"]}


def test_mine_is_the_callers_own_open_work_with_a_reason_soonest_first(b):
    d = _move(b, _new(b), "approved")
    _add(b, d, "Late", "2027-03-01")
    _add(b, d, "Soon", "2027-03-17")
    _add(b, d, "Later", "2027-03-18")  # no reason
    _add(b, d, "Somebody else's", "2027-03-01", owner=b.sam)
    stuck = _add(b, d, "Stuck")
    commitments.record_update(stuck.id, "x", new_status="blocked", expected_version=1, workspace_id=b.ws, clearance=4)
    gone = _add(b, d, "Gone", "2027-03-01")
    commitments.record_update(gone.id, "x", new_status="cancelled", expected_version=1, workspace_id=b.ws, clearance=4)
    mended = _add(b, d, "Mended by me")
    commitments.update_commitment(mended.id, expected_version=1, reason="r", title="Mended by me",
                                  accountable_team="Ops", workspace_id=b.ws, clearance=4, actor_principal_id=b.actor)
    changed = _add(b, d, "Changed")
    commitments.update_commitment(changed.id, expected_version=1, reason="r", accountable_team="Ops",
                                  workspace_id=b.ws, clearance=4)  # not by the caller
    colleague = str(uuid.uuid4())
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Colleague', 'exec', 3)", (colleague,))
    for title, writer in (("Told by a colleague", None), ("Told by me", b.actor)):
        told = _add(b, d, title)
        commitments.record_update(told.id, "x", expected_version=1, workspace_id=b.ws, clearance=4, actor_principal_id=b.actor)
        if writer is None:
            _admin("UPDATE commitment_update SET written_by = %s WHERE commitment_id = %s", (colleague, told.id))
    secret = _add(b, d, "Halberd", "2027-03-01")
    _admin("UPDATE commitment SET sensitivity = 3 WHERE id = %s", (secret.id,))

    http = _client(b)
    assert _mine(http) == {"Halberd": ["overdue"], "Late": ["overdue"], "Soon": ["due_soon"],
                           "Stuck": ["blocked"], "Changed": ["changed"], "Told by a colleague": ["changed"]}
    assert list(_mine(http))[-3:] == ["Told by a colleague", "Changed", "Stuck"]  # no date sorts last
    low = _client(b, 0)
    assert "Halberd" not in _mine(low) and "Halberd" not in low.get("/api/commitments/mine?today=2027-03-10").text
    assert http.get("/api/commitments/mine", params={"today": TODAY}).json()["reminder_days"] == 7

    _admin("UPDATE workspace SET reminder_days = 0 WHERE id = %s", (b.ws,))
    assert set(_mine(http)) == {"Halberd", "Late", "Stuck"}


def test_work_of_a_replaced_decision_says_so_unless_the_decision_is_above_the_reader(b):
    d = _move(b, _new(b), "approved")
    _add(b, d, "Old work")
    _admin("UPDATE decision SET status = 'superseded' WHERE id = %s", (d.id,))
    assert _mine(_client(b, 0)) == {"Old work": ["decision_replaced"]}
    _admin("UPDATE decision SET sensitivity = 3 WHERE id = %s", (d.id,))
    assert _mine(_client(b, 0)) == {}
    other = _new(b, "Second")
    _add(b, other, "Early work")
    assert "Early work" not in _mine(_client(b))
    _move(b, other, "rejected")
    assert _mine(_client(b))["Early work"] == ["decision_dropped"]


def test_every_commitment_names_its_decision_writer_and_sends(b):
    d = _move(b, _new(b, "Hire"), "approved")
    c = _add(b, d, "Write the advert")
    assert (c.decision_title, c.decision_status, c.deliveries) == ("Hire", "approved", [])
    http = _client(b)
    said = http.post(f"/api/commitments/{c.id}/updates", json={"note": "Started", "expected_version": 1,
                                                              "new_status": "in_progress"}).json()
    assert (said["updates"][0]["written_by"], said["decision_title"]) == ("Raj", "Hire")
    for status, age in (("failed", "2 days"), ("waiting", "1 day")):
        _admin("INSERT INTO delivery (workspace_id, commitment_id, kind, recipient, subject, body, confirmed_by,"
               " status, confirmed_at) VALUES (%s, %s, 'reminder', 'a@b.example', 's', 'b', %s, %s,"
               " now() - %s::interval)", (b.ws, c.id, b.actor, status, age))

    reads = [
        http.get(f"/api/commitments/{c.id}").json(),
        http.get("/api/commitments").json()[0],
        http.get("/api/commitments", params={"open_only": True}).json()[0],  # the one-statement path
        http.get("/api/commitments/page", params={"today": TODAY}).json()["items"][0],
    ]
    for got in reads:
        assert (got["decision_title"], got["decision_status"]) == ("Hire", "approved")
        assert [(s["status"], s["confirmed_by"]) for s in got["deliveries"]] == [("waiting", "Raj"), ("failed", "Raj")]
        assert got["updates"][0]["written_by"] == "Raj"

    _admin("UPDATE decision SET sensitivity = 3 WHERE id = %s", (d.id,))
    low = _client(b, 0)
    for path in (f"/api/commitments/{c.id}", "/api/commitments?open_only=true"):
        assert "Hire" not in low.get(path).text
    got = low.get(f"/api/commitments/{c.id}").json()
    assert (got["decision_title"], got["decision_status"]) == (None, None)
