"""The pack review says what changed since the board last met (P8)."""

import os
import uuid
from datetime import date

import psycopg
import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

from callosum import store
from callosum.config import settings
from meridian import commitments, prep

pytestmark = pytest.mark.integration


def _admin(sql: str, params: tuple = ()):
    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        row = cur.fetchone() if cur.description else None
        conn.commit()
        return str(row[0]) if row else None


@pytest.fixture
def ws():
    made = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (made, f"since-{made[:8]}", made))
    yield made
    for table in ("audit_event", "commitment", "decision", "meeting", "board_member", "workspace"):
        _admin(f"DELETE FROM {table} WHERE {'id' if table == 'workspace' else 'workspace_id'} = %s", (made,))


def _meeting(ws, status, when):
    return _admin("INSERT INTO meeting (title, status, scheduled_start, workspace_id) VALUES ('Board', %s, %s, %s) RETURNING id",
                  (status, when, ws))


def test_what_changed_since_the_last_meeting(ws):
    ada, bo = (_admin("INSERT INTO board_member (full_name, role, workspace_id) VALUES (%s, 'director', %s) RETURNING id", (n, ws))
               for n in ("Ada", "Bo"))
    first = _meeting(ws, "completed", "2020-01-10T10:00Z")
    decision = _admin("INSERT INTO decision (meeting_id, title, status, workspace_id) VALUES (%s, 'Open an office', 'approved', %s) RETURNING id",
                      (first, ws))

    def make(title, sensitivity=0):
        with store.pg(ws) as conn:
            return commitments.insert_commitment(conn, decision, title, ada, workspace_id=ws, clearance=4,
                                                 sensitivity=sensitivity, due_date=date(2030, 1, 1))

    def say(work, version, status=None, note="n"):
        return commitments.record_update(work.id, note, expected_version=version, new_status=status,
                                         workspace_id=ws, clearance=4)

    old, quiet, hidden = make("Sign the lease"), make("Nothing happens"), make("Secret work", 3)
    # Before the last meeting: older than the cut, so only what comes after is a change.
    for work in (old, quiet, hidden):
        _admin("UPDATE commitment SET created_at = '2019-01-01' WHERE id = %s", (work.id,))
    say(old, 1, "blocked")
    _admin("UPDATE commitment_update SET created_at = '2019-06-01' WHERE commitment_id = %s", (old.id,))
    say(old, 2, "in_progress", "moving again")
    commitments.update_commitment(old.id, expected_version=3, reason="why", owner_board_member_id=bo,
                                  due_date=date(2030, 2, 1), workspace_id=ws, clearance=4)
    say(old, 4, "completed", "done")
    say(hidden, 1, "in_progress", "a secret note")
    new = make("Hire a manager")
    upcoming = _meeting(ws, "draft", "2031-01-01T10:00Z")

    review = prep.pack_review(upcoming, clearance=1, workspace_id=ws)
    assert review.changed_since.year == 2020
    changed = {c.title: c for c in review.changed_commitments}
    assert set(changed) == {"Sign the lease", "Hire a manager"} and review.changed_commitments_withheld == 1
    lease = changed["Sign the lease"]
    assert (lease.owner_name, lease.status, lease.decision_title) == ("Bo", "completed", "Open an office")
    assert {(c["what"], c["from"], c["to"]) for c in lease.changes} == {
        ("reopened", "blocked", "in_progress"), ("completed", "in_progress", "completed"),
        ("owner", "Ada", "Bo"), ("due_date", "2030-01-01", "2030-02-01"),
    }
    assert [c["what"] for c in changed["Hire a manager"].changes] == ["new"]
    assert "ecret" not in str(review)

    still_open = {c.title: c for c in review.open_commitments}
    assert set(still_open) == {"Nothing happens", "Hire a manager"} and review.open_commitments_withheld == 1
    assert still_open["Nothing happens"].decision_status == "approved"
    assert still_open["Nothing happens"].last_update_at is None

    full = {c.title: c for c in prep.pack_review(upcoming, clearance=4, workspace_id=ws).open_commitments}
    assert full["Secret work"].last_update_note == "a secret note" and full["Secret work"].decision_id == decision
    assert new.id == full["Hire a manager"].id

    # No completed meeting before it: nothing to compare with.
    none = prep.pack_review(first, clearance=4, workspace_id=ws)
    assert (none.changed_since, none.changed_commitments, none.changed_commitments_withheld) == (None, [], 0)

    # Restricted after its work was made: the work stays open to read, the decision's title does not.
    _admin("UPDATE decision SET sensitivity = 3 WHERE id = %s", (decision,))
    less = prep.pack_review(upcoming, clearance=1, workspace_id=ws)
    assert less.open_commitments and less.changed_commitments and "Open an office" not in str(less)
