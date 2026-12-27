"""Who was at a meeting (P6, FR-LIVE-04): a person says so, and a correction keeps what it said before."""

from __future__ import annotations

import inspect
import uuid
from types import SimpleNamespace

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum.config import settings
from callosum.retrieve import Principal
from meridian import attendance, board_members, meetings
from meridian.api import deps, errors
from meridian.api import meetings as meetings_api


def test_no_model_can_say_who_came():
    assert not {"llm", "extract"} & set(vars(attendance))
    assert "llm" not in inspect.getsource(attendance)


@pytest.mark.parametrize("change", [
    {"attendance": "present"}, {}, {"board_member_id": str(uuid.uuid4()), "guest_name": "Ana"}, {"guest_name": "  "},
])
def test_an_unclear_entry_is_refused_before_the_database(monkeypatch, change):
    monkeypatch.setattr(attendance.store, "pg", lambda *_a: pytest.fail("reached the database"))
    state = change.pop("attendance", "in_person")
    with pytest.raises(attendance.AttendanceValidationError):
        attendance.record_attendee(str(uuid.uuid4()), state, workspace_id="w", actor_principal_id="a", **change)


def _admin(sql: str, params: tuple = ()) -> list:
    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else []


@pytest.fixture
def room():
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"room-{ws[:8]}", ws))
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    _admin("INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, 'founder', 4, true)",
           (actor, ws))
    meeting = meetings.create_meeting("Q4", workspace_id=ws).id
    member = board_members.create_member("Marcus Webb", "director", workspace_id=ws, actor_principal_id=actor).id
    _admin("UPDATE meeting SET status = 'in_progress' WHERE id = %s", (meeting,))
    app = FastAPI()
    errors.install_exception_handlers(app)
    app.include_router(meetings_api.router)
    app.dependency_overrides[deps.current_principal] = lambda: Principal(
        id=uuid.UUID(actor), name="Raj", role="founder", clearance=4, workspace_id=ws)
    yield SimpleNamespace(ws=ws, meeting=meeting, member=member, api=TestClient(app), url=f"/api/meetings/{meeting}/attendees")
    for table in ("audit_event", "record_correction", "meeting_attendee", "meeting", "board_member", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))
    _admin("DELETE FROM principal WHERE id = %s", (actor,))


@pytest.mark.integration
def test_attendance_is_recorded_once_and_corrected_with_a_reason(room):
    assert room.api.get(room.url).json() == []  # nobody is assumed to have come
    made = room.api.post(room.url, json={"board_member_id": room.member, "attendance": "in_person"})
    assert made.status_code == 201, made.text
    guest = room.api.post(room.url, json={"guest_name": " Ana Ito ", "attendance": "remote"}).json()
    assert room.api.post(room.url, json={"board_member_id": room.member, "attendance": "absent"}).status_code == 409
    assert room.api.post(room.url, json={"guest_name": "ana ito", "attendance": "absent"}).status_code == 409

    one = f"{room.url}/{made.json()['id']}"
    fix = {"expected_version": 1, "attendance": "remote", "reason": "He dialled in"}
    assert room.api.patch(one, json=fix | {"reason": " "}).status_code == 422
    assert room.api.patch(one, json=fix | {"attendance": "in_person"}).status_code == 422  # nothing changed
    assert room.api.patch(one, json=fix | {"guest_name": "Mark"}).status_code == 422
    fixed = room.api.patch(one, json=fix)
    assert (fixed.status_code, fixed.json()["attendance"], fixed.json()["version"]) == (200, "remote", 2)
    assert room.api.patch(one, json=fix | {"attendance": "absent"}).status_code == 409  # read before the change

    history = room.api.get(f"{one}/history").json()
    assert history["source"] is None
    [c] = history["corrections"]
    assert (c["changes"], c["reason"], c["corrected_by"]) == (
        {"attendance": {"from": "in_person", "to": "remote"}}, "He dialled in", "Raj")
    assert room.api.patch(f"{room.url}/{guest['id']}", json={
        "expected_version": 1, "guest_name": "Ana Itō", "reason": "Spelling"}).json()["name"] == "Ana Itō"
    assert [a["name"] for a in room.api.get(room.url).json()] == ["Marcus Webb", "Ana Itō"]
    events = _admin("SELECT action, payload::text FROM audit_event WHERE aggregate_type = 'meeting_attendee' AND workspace_id = %s", (room.ws,))
    assert sorted(a for a, _ in events) == ["recorded", "recorded", "updated", "updated"]
    assert not any("Ana" in p for _, p in events)


@pytest.mark.integration
@pytest.mark.parametrize("state,start,refused", [
    ("draft", None, True), ("cancelled", None, True), ("scheduled", "now() + interval '1 day'", True),
    ("scheduled", "now() - interval '1 day'", False), ("completed", None, False),
])
def test_only_a_meeting_that_was_held_has_attendees(room, state, start, refused):
    _admin(f"UPDATE meeting SET status = %s, scheduled_start = {start or 'NULL'} WHERE id = %s", (state, room.meeting))
    got = room.api.post(room.url, json={"board_member_id": room.member, "attendance": "absent"}).status_code
    assert got == (409 if refused else 201)


@pytest.mark.integration
def test_another_company_can_neither_see_nor_touch_it(room):
    made = room.api.post(room.url, json={"board_member_id": room.member, "attendance": "absent"}).json()
    other = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (other, f"other-{other[:8]}", other))
    try:
        with pytest.raises(meetings.MeetingNotFound):
            attendance.list_attendees(room.meeting, workspace_id=other)
        with pytest.raises(attendance.AttendeeNotFound):
            attendance.correct_attendee(room.meeting, made["id"], expected_version=1, reason="x", attendance="remote",
                                        workspace_id=other, actor_principal_id=str(uuid.uuid4()))
        with pytest.raises(attendance.AttendeeNotFound):
            attendance.attendee_history(room.meeting, made["id"], workspace_id=other, clearance=4)
        with pytest.raises(attendance.AttendeeNotFound):  # the right company, the wrong meeting
            attendance.attendee_history(str(uuid.uuid4()), made["id"], workspace_id=room.ws, clearance=4)
    finally:
        _admin("DELETE FROM workspace WHERE id = %s", (other,))


@pytest.mark.integration
def test_the_app_can_never_delete_an_entry(room):
    with attendance.store.pg(room.ws) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("DELETE FROM meeting_attendee")
