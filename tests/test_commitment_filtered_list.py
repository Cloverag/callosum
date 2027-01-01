"""A filtered list reads records and trails in one statement and splits the rows here: a mistake
in the split would show a commitment twice, or with somebody else's trail, and fail nothing."""

import uuid
from datetime import date, datetime, timezone

from meridian import commitments


def test_joined_rows_become_one_record_each_with_its_own_trail(monkeypatch):
    now = datetime(2027, 1, 1, tzinfo=timezone.utc)
    first, second = uuid.uuid4(), uuid.uuid4()

    def row(record, note):
        return dict(
            id=record, decision_id=uuid.uuid4(), resolution_id=None, owner_board_member_id=uuid.uuid4(),
            accountable_team=None, title="t", detail=None, due_date=date(2027, 1, 2), status="open",
            completed_at=None, external_system=None, external_task_id=None, delivery_status="not_dispatched",
            delivery_attempts=0, version=1, created_at=now, updated_at=now, workspace_id=uuid.uuid4(), sensitivity=0,
            u_id=uuid.uuid4() if note else None, u_note=note, u_new_status=None, u_author=None,
            u_created_at=now if note else None,
            u_written_by=None, decision_title=None, decision_status=None,
        )

    class Found:
        def fetchall(self):
            return [row(first, "a"), row(first, "b"), row(second, None)]

    class Sent:
        def fetchall(self):
            return []

    monkeypatch.setattr(commitments.store, "read", lambda *_: [Found(), Sent()])
    listed = commitments.list_commitments(open_only=True)
    assert [(c.id, [u.note for u in c.updates]) for c in listed] == [(str(first), ["a", "b"]), (str(second), [])]
    assert {u.commitment_id for u in listed[0].updates} == {str(first)}
