"""The pack review uses the domain's one definition of "overdue" (#238).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_prep_overdue.py``.

Open, in progress or blocked, and due before today. A query of its own once left out blocked
work, the one a board most needs to see, and counted work due today.
"""

import datetime as dt
import os
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip(
        "set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests",
        allow_module_level=True,
    )

import psycopg

from callosum import identity
from callosum.config import settings
from meridian import board_members, commitments, decisions, meetings, prep

pytestmark = pytest.mark.integration

TODAY = dt.datetime.now(dt.timezone.utc).date()
PAST = TODAY - dt.timedelta(days=3)


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)
        conn.commit()


@pytest.fixture
def board():
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    clearance = identity.ROLE_TO_CLEARANCE["director"]
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"od-{ws[:8]}", ws))
    _admin(
        "INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, 'director', %s)",
        (actor, f"Overdue {actor[:6]}", clearance),
    )
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
        " VALUES (%s, %s, 'director', %s, true)",
        (actor, ws, clearance),
    )
    meeting = meetings.create_meeting("Q4 Board Meeting", workspace_id=ws)
    decision = decisions.create_decision(meeting.id, "Ship pricing B", workspace_id=ws)
    owner = board_members.create_member("Owner", "director", workspace_id=ws, actor_principal_id=actor).id

    def commitment(title, due, *moves):
        c = commitments.create_commitment(decision.id, title, owner, due_date=due, workspace_id=ws)
        for status in moves:
            c = commitments.record_update(c.id, f"-> {status}", expected_version=c.version,
                                          new_status=status, workspace_id=ws)
        return c.id

    ids = {
        "open_past": commitment("Open, past due", PAST),
        "in_progress_past": commitment("In progress, past due", PAST, "in_progress"),
        "blocked_past": commitment("Blocked, past due", PAST, "blocked"),
        "due_today": commitment("Due today", TODAY),
        "completed_past": commitment("Completed, past due", PAST, "in_progress", "completed"),
        "no_date": commitment("No due date", None),
    }
    try:
        yield ws, meeting.id, ids
    finally:
        for table in ("audit_event", "commitment_update", "commitment", "decision",
                      "board_member", "meeting", "membership"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))
        _admin("DELETE FROM principal WHERE id = %s", (actor,))


EXPECTED = {"open_past", "in_progress_past", "blocked_past"}


def test_the_review_marks_exactly_what_is_overdue(board):
    ws, meeting_id, ids = board
    review = prep.pack_review(meeting_id, workspace_id=ws, clearance=4)
    assert {c.id for c in review.open_commitments if c.overdue} == {ids[k] for k in EXPECTED}


def test_the_readers_own_day_decides(board):
    """UTC is already tomorrow on an American evening."""
    ws, meeting_id, ids = board
    review = prep.pack_review(meeting_id, workspace_id=ws, clearance=4, today=TODAY + dt.timedelta(days=1))
    assert {c.id for c in review.open_commitments if c.overdue} == {ids[k] for k in EXPECTED | {"due_today"}}
