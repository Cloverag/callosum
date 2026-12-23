"""An agenda item links to the commitment or decision it was raised from (#110).

The first two tests need no database. The rest run deliberately:
``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_agenda_source.py``.

Suppression used to compare titles, so renaming an item brought its suggestion back and
two commitments with one title hid each other. These pin suppression by source id.
"""

import datetime as dt
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import psycopg
import pytest
from pydantic import ValidationError

from callosum import identity
from callosum.config import settings
from meridian import agenda, audit, board_members, commitments, decisions, meetings, prep
from meridian.agenda import AgendaItemValidationError
from meridian.api.agenda import AgendaItemPatch

PAST = dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=3)


def test_two_sources_are_refused():
    with pytest.raises(AgendaItemValidationError, match="only one source"):
        agenda.create_agenda_item(
            str(uuid.uuid4()), "Both",
            source_commitment_id=str(uuid.uuid4()), source_decision_id=str(uuid.uuid4()),
        )


@pytest.mark.parametrize("field", ["source_commitment_id", "source_decision_id"])
def test_a_source_cannot_be_edited(field):
    with pytest.raises(ValidationError):
        AgendaItemPatch(expected_version=1, **{field: str(uuid.uuid4())})


# --- Against a real Postgres -------------------------------------------------


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


def _board(label: str) -> SimpleNamespace:
    """A workspace with a meeting, one open decision and two overdue, same-titled commitments."""
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    clearance = identity.ROLE_TO_CLEARANCE["founder"]
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"{label}-{ws[:8]}", ws))
    _admin(
        "INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, 'founder', %s)",
        (actor, f"Source {actor[:6]}", clearance),
    )
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
        " VALUES (%s, %s, 'founder', %s, true)",
        (actor, ws, clearance),
    )
    meeting = meetings.create_meeting("Q4 Board Meeting", workspace_id=ws)
    decision = decisions.create_decision(meeting.id, "Ship pricing B", workspace_id=ws)
    owner = board_members.create_member("Owner", "director", workspace_id=ws, actor_principal_id=actor)
    first, second = (
        commitments.create_commitment(decision.id, "Review Budget", owner.id, due_date=PAST, workspace_id=ws)
        for _ in range(2)
    )
    return SimpleNamespace(
        ws=ws, actor=actor, meeting=meeting.id, decision=decision.id, first=first.id, second=second.id
    )


def _drop(b: SimpleNamespace) -> None:
    for table in ("audit_event", "agenda_item", "commitment", "decision", "board_member", "meeting", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (b.ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (b.ws,))
    _admin("DELETE FROM principal WHERE id = %s", (b.actor,))


@pytest.fixture
def b():
    board = _board("src")
    try:
        yield board
    finally:
        _drop(board)


def _suggested(b: SimpleNamespace, meeting_id: str | None = None) -> set[str]:
    return {
        s["source"]["id"]
        for s in prep.get_agenda_suggestions(meeting_id or b.meeting, workspace_id=b.ws)
    }


@pytest.mark.integration
def test_same_titled_commitments_are_suggested_independently(b):
    assert _suggested(b) == {b.first, b.second, b.decision}

    agenda.create_agenda_item(b.meeting, "Review Budget", source_commitment_id=b.first, workspace_id=b.ws)

    assert _suggested(b) == {b.second, b.decision}


@pytest.mark.integration
def test_renaming_an_item_does_not_bring_its_suggestion_back(b):
    for title, source in (("Review Budget", {"source_commitment_id": b.first}),
                          ("Ship pricing B", {"source_decision_id": b.decision})):
        item = agenda.create_agenda_item(b.meeting, title, workspace_id=b.ws, **source)
        renamed = agenda.update_agenda_item(
            item.id, expected_version=item.version, title="Something else", workspace_id=b.ws
        )
        assert (renamed.source_commitment_id, renamed.source_decision_id) == (
            item.source_commitment_id, item.source_decision_id)

    assert _suggested(b) == {b.second}


@pytest.mark.integration
def test_only_a_link_on_this_meetings_agenda_suppresses(b):
    # A matching title with no link does not (an item made before the link existed) ...
    agenda.create_agenda_item(b.meeting, "Review Budget", workspace_id=b.ws)
    # ... and neither does a link on another meeting's agenda.
    other = meetings.create_meeting("Q1 Board Meeting", workspace_id=b.ws)
    agenda.create_agenda_item(other.id, "Review Budget", source_commitment_id=b.first, workspace_id=b.ws)

    assert _suggested(b) == {b.first, b.second, b.decision}
    assert _suggested(b, other.id) == {b.second, b.decision}


@pytest.mark.integration
def test_linked_items_do_not_use_up_the_suggestion_limit(b):
    """Six open decisions, five already added: the sixth must still be suggested."""
    extra = [decisions.create_decision(b.meeting, f"D{i}", workspace_id=b.ws).id for i in range(5)]
    for d in [b.decision, *extra[:4]]:
        agenda.create_agenda_item(b.meeting, "Added", source_decision_id=d, workspace_id=b.ws)

    assert _suggested(b) == {b.first, b.second, extra[4]}


@pytest.mark.integration
def test_a_source_in_another_workspace_is_refused_like_a_missing_one(b):
    other = _board("other")
    try:
        for source in ({"source_commitment_id": other.first}, {"source_decision_id": other.decision},
                       {"source_commitment_id": str(uuid.uuid4())}, {"source_decision_id": str(uuid.uuid4())}):
            with pytest.raises(AgendaItemValidationError, match="not found"):
                agenda.create_agenda_item(b.meeting, "Theirs", workspace_id=b.ws, **source)
        assert agenda.list_agenda_items(b.meeting, workspace_id=b.ws) == []

        # The schema refuses it too, for a writer that skips the domain and RLS.
        for column, source in (("source_commitment_id", other.first), ("source_decision_id", other.decision)):
            with pytest.raises(psycopg.errors.ForeignKeyViolation):
                _admin(
                    f"INSERT INTO agenda_item (meeting_id, title, position, workspace_id, {column})"
                    " VALUES (%s, 'Theirs', 1, %s, %s)",
                    (b.meeting, b.ws, source),
                )
    finally:
        _drop(other)


@pytest.mark.integration
def test_the_database_refuses_two_sources(b):
    with pytest.raises(psycopg.errors.CheckViolation, match="agenda_item_one_source"):
        _admin(
            "INSERT INTO agenda_item (meeting_id, title, position, workspace_id,"
            " source_commitment_id, source_decision_id) VALUES (%s, 'Both', 1, %s, %s, %s)",
            (b.meeting, b.ws, b.first, b.decision),
        )


@pytest.mark.integration
def test_deleting_the_source_clears_the_link_and_keeps_the_item(b):
    # A decision with no commitments, so deleting it cascades to nothing else here.
    decision = decisions.create_decision(b.meeting, "Hire a CFO", workspace_id=b.ws).id
    items = [
        agenda.create_agenda_item(b.meeting, "Budget", source_commitment_id=b.first, workspace_id=b.ws),
        agenda.create_agenda_item(b.meeting, "CFO", source_decision_id=decision, workspace_id=b.ws),
    ]

    _admin("DELETE FROM commitment WHERE id = %s", (b.first,))
    _admin("DELETE FROM decision WHERE id = %s", (decision,))

    after = agenda.list_agenda_items(b.meeting, workspace_id=b.ws)
    assert [i.id for i in after] == [i.id for i in items]
    assert all(i.source_commitment_id is None and i.source_decision_id is None for i in after)
    assert all(i.workspace_id == b.ws for i in after)


@pytest.mark.integration
def test_the_audit_event_records_the_source(b):
    item = agenda.create_agenda_item(
        b.meeting, "Budget", source_commitment_id=b.first, workspace_id=b.ws, actor_principal_id=b.actor
    )
    [event] = audit.list_audit_events(aggregate_type="agenda_item", aggregate_id=item.id, workspace_id=b.ws)
    assert event.payload["source_commitment_id"] == b.first
    assert event.payload["source_decision_id"] is None


@pytest.mark.integration
def test_the_source_is_locked_before_the_meeting(b):
    """`decisions` locks a decision, then its meeting. The opposite order would deadlock."""
    with ThreadPoolExecutor(1) as pool, psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute("SELECT 1 FROM decision WHERE id = %s FOR UPDATE", (b.decision,))
        adding = pool.submit(
            agenda.create_agenda_item, b.meeting, "Pricing", source_decision_id=b.decision, workspace_id=b.ws
        )
        try:
            time.sleep(1)  # let it reach the decision and wait there
            assert not adding.done()
            conn.execute("SELECT 1 FROM meeting WHERE id = %s FOR SHARE NOWAIT", (b.meeting,))
        finally:
            conn.rollback()  # releases the waiting thread, whatever the assertion said
        assert adding.result(timeout=10).source_decision_id == b.decision
