"""A position belongs to a person, and a director reports on their own work (P8.5, 31 and 6).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_position_by_person.py``.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum.identity import ROLE_TO_CLEARANCE
from callosum.retrieve import Principal
from meridian import board_members, commitments, decisions
from meridian.api import commitments as commitments_api
from meridian.api import decisions as decisions_api
from meridian.api import deps, errors

from tests.test_decision_record import _admin, _move, _new, b as board  # noqa: F401  (also skips when ungated)

pytestmark = pytest.mark.integration


@pytest.fixture
def b(board):  # noqa: F811
    yield board
    _admin("DELETE FROM commitment_update WHERE workspace_id = %s", (board.ws,))


def _said(b, d) -> list[tuple]:
    return sorted((s.person_name, s.stance, str(s.board_member_id) if s.board_member_id else None)
                  for s in decisions.get_decision(d.id, workspace_id=b.ws, clearance=4).stances)


def _say(b, d, name=None, stance="SUPPORTED", **kw):
    return decisions.record_stance(d.id, name, stance, workspace_id=b.ws, clearance=4, **kw)


def _as(b, role: str) -> TestClient:
    """The session member, so the route's own rule about roles still applies."""
    _admin("UPDATE membership SET role = %s WHERE principal_id = %s", (role, b.actor))
    app = FastAPI()
    app.include_router(commitments_api.router)
    app.include_router(decisions_api.router)
    errors.install_exception_handlers(app)
    app.dependency_overrides[deps.current_member] = lambda: Principal(
        id=uuid.UUID(b.actor), name="Raj", role=role, clearance=ROLE_TO_CLEARANCE[role], workspace_id=b.ws)
    return TestClient(app)


def test_somebody_renamed_keeps_one_position(b):
    d = _new(b)
    _say(b, d, "Sam Roy")
    sam = next(m for m in board_members.list_members(workspace_id=b.ws) if m.id == b.sam)
    board_members.update_member(b.sam, expected_version=sam.version, full_name="Sam Roy-Iyer", workspace_id=b.ws)
    _say(b, d, "Sam Roy-Iyer", "OPPOSED")
    assert _said(b, d) == [("Sam Roy-Iyer", "OPPOSED", str(b.sam))]


def test_two_of_one_name_each_have_a_position_and_must_be_told_apart(b):
    other = board_members.create_member("Sam Roy", "observer", workspace_id=b.ws).id
    d = _new(b)
    with pytest.raises(decisions.DecisionValidationError, match="Say which one"):
        _say(b, d, "Sam Roy")
    _say(b, d, board_member_id=b.sam)
    _say(b, d, stance="OPPOSED", board_member_id=other)
    assert sorted(_said(b, d), key=lambda r: r[1]) == [("Sam Roy", "OPPOSED", str(other)), ("Sam Roy", "SUPPORTED", str(b.sam))]
    with pytest.raises(decisions.DecisionValidationError, match="by person_name or by board_member_id"):
        _say(b, d, "Sam Roy", board_member_id=b.sam)
    with pytest.raises(decisions.DecisionValidationError, match="active board member"):
        _say(b, d, board_member_id=str(uuid.uuid4()))


def test_what_somebody_said_before_joining_the_board_stays_theirs(b):
    d = _new(b)
    _say(b, d, "Ana Ito")
    _say(b, d, "Ana Ito", "REQUESTED")
    assert _said(b, d) == [("Ana Ito", "REQUESTED", None)]
    ana = board_members.create_member("Ana Ito", "director", workspace_id=b.ws).id
    _say(b, d, "Ana Ito", "OPPOSED")
    assert _said(b, d) == [("Ana Ito", "OPPOSED", str(ana))]
    settled = _move(b, d, "approved")
    with pytest.raises(psycopg.errors.RestrictViolation):
        _admin("UPDATE decision_stance SET board_member_id = %s WHERE decision_id = %s", (b.sam, settled.id))


def test_a_director_takes_a_position_for_their_own_seat_only(b):
    mine = board_members.create_member("Sam Roy", "director", workspace_id=b.ws, principal_id=b.actor).id
    d = _new(b)
    http = _as(b, "director")
    url = f"/api/decisions/{d.id}/stance"
    # The namesake's seat is not theirs, though the name is the same.
    assert http.post(url, json={"board_member_id": str(b.sam), "stance": "OPPOSED"}).status_code == 403
    assert http.post(url, json={"board_member_id": str(mine), "stance": "OPPOSED"}).status_code == 201
    assert _said(b, d) == [("Sam Roy", "OPPOSED", str(mine))]


def test_a_director_reports_on_their_own_work_and_cannot_call_it_off(b):
    mine = board_members.create_member("Raj", "director", workspace_id=b.ws, principal_id=b.actor).id
    d = _move(b, _new(b), "approved")
    own, other = (commitments.create_commitment(d.id, "Call the bank", who, workspace_id=b.ws, clearance=4) for who in (mine, b.sam))

    def report(http, c, **body):
        return http.post(f"/api/commitments/{c.id}/updates", json={"note": "On it", "expected_version": 1, **body})

    director = _as(b, "director")
    assert report(director, other).status_code == 403
    assert report(director, own, new_status="cancelled").status_code == 403
    assert director.patch(f"/api/commitments/{own.id}", json={"expected_version": 1, "reason": "x", "title": "y"}).status_code == 403
    assert report(director, own, new_status="in_progress").json()["status"] == "in_progress"
    for role in ("observer", "investor", "advisor"):
        assert report(_as(b, role), own, expected_version=2).status_code == 403
    # Somebody who has left the board speaks for nobody.
    _admin("UPDATE board_member SET active = false WHERE id = %s", (mine,))
    assert report(_as(b, "director"), own, expected_version=2).status_code == 403


def test_a_position_kept_by_name_alone_is_not_taken_by_a_namesake(b):
    """`0044` links none of two people with one name, so neither may write over it."""
    d = _new(b)
    _admin("INSERT INTO decision_stance (decision_id, person_name, stance, comment, workspace_id)"
           " VALUES (%s, 'Sam Roy', 'OPPOSED', 'Said by the first Sam', %s)", (d.id, b.ws))
    other = board_members.create_member("Sam Roy", "observer", organization="Kite", workspace_id=b.ws).id
    _say(b, d, board_member_id=other)
    assert sorted(s[1:] for s in _said(b, d)) == [("OPPOSED", None), ("SUPPORTED", str(other))]

    minutes_of = _draft(b, d)
    assert "Sam Roy (Kite): backed it." in minutes_of and "Sam Roy (not known which): opposed it." in minutes_of


def test_somebody_who_left_gets_no_second_position_by_name(b):
    d = _new(b)
    _say(b, d, "Sam Roy")
    _admin("UPDATE board_member SET active = false WHERE id = %s", (b.sam,))
    with pytest.raises(decisions.DecisionLockedError, match="has left the board"):
        _say(b, d, "Sam Roy", "OPPOSED")


def _draft(b, d) -> str:
    from meridian import minutes
    _admin("UPDATE meeting SET status = 'in_progress' WHERE id = %s", (b.meeting,))
    return minutes.draft_minutes(b.meeting, workspace_id=b.ws).body


def test_two_of_one_name_are_told_apart_and_a_hidden_one_is_not_hinted_at(b):
    d = _new(b)
    twin = board_members.create_member("Sam Roy", "observer", organization="Halberd", workspace_id=b.ws, actor_principal_id=b.actor)
    _say(b, d, board_member_id=b.sam)
    _say(b, d, stance="OPPOSED", board_member_id=twin.id)

    def notes(clearance):
        return {s.stance: s.person_note for s in decisions.get_decision(d.id, workspace_id=b.ws, clearance=clearance).stances}

    told = notes(4)
    assert told["OPPOSED"] == "Halberd" and told["SUPPORTED"] not in (None, "Halberd")
    _admin("UPDATE decision_stance SET sensitivity = 3 WHERE board_member_id = %s", (twin.id,))
    assert notes(1) == {"SUPPORTED": None}


def test_recording_a_position_again_does_not_open_it(b):
    d = _new(b)
    _say(b, d, board_member_id=b.sam, sensitivity=3)
    _say(b, d, stance="OPPOSED", board_member_id=b.sam)  # as the form does: it names no level
    assert [s.stance for s in decisions.get_decision(d.id, workspace_id=b.ws, clearance=4).stances] == ["OPPOSED"]
    low = decisions.get_decision(d.id, workspace_id=b.ws, clearance=1)
    assert (low.stances, low.withheld_stances) == ([], 1)
