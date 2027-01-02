"""The minutes draft (P7): made from the meeting's records, and only what everybody may read.

``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_minutes_draft.py``.
"""

import os
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum.config import settings
from callosum.retrieve import Principal
from meridian.api import deps, errors
from meridian.api import minutes as minutes_api

pytestmark = pytest.mark.integration

#: In everything above level 0.
SECRET = "ZZQX"


def _admin(sql: str, params: tuple = ()) -> list:
    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else []


def _new(table: str, ws: str, **row) -> str:
    row |= {"workspace_id": ws}
    return str(_admin(
        f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))}) RETURNING id",
        tuple(row.values()),
    )[0][0])


def _client(ws: str, role: str, actor: str | None = None) -> TestClient:
    app = FastAPI()
    app.include_router(minutes_api.router)
    errors.install_exception_handlers(app)
    # The session member, so `current_principal` still applies the editor rule.
    app.dependency_overrides[deps.current_member] = lambda: Principal(
        id=uuid.UUID(actor) if actor else uuid.uuid4(), name=role, role=role, clearance=4, workspace_id=ws)
    return TestClient(app)


@pytest.fixture
def ws():
    ws = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"draft-{ws[:8]}", ws))
    yield ws
    for table in ("meeting_attendee", "decision_stance", "commitment", "agenda_item", "decision",
                  "board_member", "meeting"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))


def _meeting(ws: str, status: str = "completed") -> str:
    return _new("meeting", ws, title="Q4 board", status=status, scheduled_start="2027-01-02 09:00+00")


def test_only_what_everybody_may_read_goes_in(ws):
    meeting = _meeting(ws)
    maya = _new("board_member", ws, full_name="Maya Chen", role="director")
    _new("meeting_attendee", ws, meeting_id=meeting, board_member_id=maya, attendance="in_person")
    _new("meeting_attendee", ws, meeting_id=meeting, guest_name="Lee Wu", attendance="absent")

    def decision(title, level=0, **extra):
        return _new("decision", ws, meeting_id=meeting, title=title, sensitivity=level, **extra)

    def stance(dec, person, level=0, comment=None):
        _new("decision_stance", ws, decision_id=dec, person_name=person, stance="SUPPORTED",
             comment=comment, sensitivity=level)

    def commitment(dec, title, level=0):
        _new("commitment", ws, decision_id=dec, owner_board_member_id=maya, title=title,
             due_date="2027-03-01", sensitivity=level)

    pending = decision("Open in Leeds", topic="Offices", requested_approval="Sign the lease",
                       owner_board_member_id=maya, effective_date="2027-02-01", rationale="Cheaper")
    stance(pending, "Maya Chen", comment="Go")
    stance(pending, f"{SECRET} person", level=4)
    commitment(pending, "Find the office")
    commitment(pending, f"{SECRET} payment", level=1)
    hidden = decision(f"{SECRET} buyout", level=4)
    # Level 0 under a restricted decision: neither written nor counted on its own.
    commitment(hidden, f"{SECRET} escrow")
    _new("agenda_item", ws, meeting_id=meeting, title="Offices", position=1)
    _new("agenda_item", ws, meeting_id=meeting, title=f"{SECRET} item", position=2, source_decision_id=hidden)

    response = _client(ws, "founder").get(f"/api/minutes/draft?meeting_id={meeting}")

    assert response.status_code == 200 and SECRET not in response.text
    assert response.json() == {
        "left_out": 3,
        "body": "\n\n".join([
            "Q4 board\n2 January 2027",
            "Present: Maya Chen\nAbsent: Lee Wu",
            "Agenda\n1. Offices",
            "Decisions",
            "Open in Leeds\nOutcome: Still open.\nTopic: Offices\nApproval asked for: Sign the lease\n"
            "Owner: Maya Chen\nTakes effect: 1 February 2027\nWhy: Cheaper\n"
            'Positions\n  Maya Chen: backed it. "Go"\n'
            "Commitments\n  Find the office. Owner: Maya Chen. Due 1 March 2027",
            "Other decisions are on record that not everybody may read. They are not written here.",
        ]),
    }
    assert _admin("SELECT count(*) FROM minutes WHERE workspace_id = %s", (ws,))[0][0] == 0


def test_minutes_never_say_that_nothing_was_decided_when_something_was(ws):
    """Found by walking through the real product: two Internal decisions, and final minutes that denied them."""
    meeting = _meeting(ws)
    _new("decision", ws, meeting_id=meeting, title=f"{SECRET} pilot", sensitivity=1)
    got = _client(ws, "founder").get(f"/api/minutes/draft?meeting_id={meeting}").json()
    assert "No decisions" not in got["body"] and "Decisions are on record that not everybody may read" in got["body"]
    assert SECRET not in got["body"] and got["left_out"] == 1


def test_an_empty_meeting_says_only_that_nothing_was_decided(ws):
    got = _client(ws, "exec").get(f"/api/minutes/draft?meeting_id={_meeting(ws, 'in_progress')}").json()
    assert got == {"body": "Q4 board\n2 January 2027\n\nNo decisions are recorded.", "left_out": 0}
    _admin("UPDATE workspace SET time_zone = 'Asia/Kolkata' WHERE id = %s", (ws,))
    _admin("UPDATE meeting SET scheduled_start = '2027-01-02 20:00+00' WHERE workspace_id = %s", (ws,))
    meeting = _admin("SELECT id FROM meeting WHERE workspace_id = %s", (ws,))[0][0]
    assert "\n3 January 2027\n" in _client(ws, "exec").get(f"/api/minutes/draft?meeting_id={meeting}").json()["body"]


def test_who_and_when_may_ask(ws):
    url = f"/api/minutes/draft?meeting_id={_meeting(ws, 'scheduled')}"
    assert _client(ws, "founder").get(url).status_code == 409
    assert _client(ws, "director").get(url).status_code == 403
    assert _client(ws, "founder").get(f"/api/minutes/draft?meeting_id={uuid.uuid4()}").status_code == 404
    assert _client(str(uuid.uuid4()), "founder").get(url).status_code == 404


def test_a_correction_says_why_on_the_new_version(ws):
    actor = str(uuid.uuid4())
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    # The audit trail takes an actor only from a member.
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
        " VALUES (%s, %s, 'founder', 4, true)", (actor, ws))
    http = _client(ws, "founder", actor)
    first = http.post("/api/minutes", json={"meeting_id": _meeting(ws), "body": "One"}).json()
    final = http.post(f"/api/minutes/{first['id']}/finalise", json={"expected_version": 1}).json()
    body = {"new_body": "Two", "expected_version": final["version"]}
    url = f"/api/minutes/{first['id']}/supersede"
    assert http.post(url, json=body | {"reason": "x" * 1001}).status_code == 422
    got = http.post(url, json=body | {"reason": " Wrong date "}).json()
    assert got["replacement"]["correction_reason"] == "Wrong date"
    assert got["superseded"]["correction_reason"] is None
    [(payload,)] = _admin(
        "SELECT payload FROM audit_event WHERE workspace_id = %s AND action = 'superseded'", (ws,))
    assert payload["reason_chars"] == 10 and "Wrong date" not in str(payload)
    _admin("DELETE FROM audit_event WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM minutes WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM membership WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM principal WHERE id = %s", (actor,))
