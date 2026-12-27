"""Who was at a meeting (P6, FR-LIVE-04).

A person says who came, never a model, and nobody is assumed to have come because they were
invited (FR-LIVE-05). "Absent" is recorded like the rest, so a missing name means that nobody
has said. A mistake is corrected, with a reason, and what it said before is kept.

Everyone in the workspace may read it, like the meeting itself.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import psycopg

from callosum import store
from meridian import audit, corrections
from meridian.board_members import BoardMemberNotFound
from meridian.meetings import MeetingNotFound

IN_PERSON, REMOTE, ABSENT = "in_person", "remote", "absent"
ATTENDANCE = frozenset({IN_PERSON, REMOTE, ABSENT})


class AttendanceError(ValueError):
    """Base class for attendance errors."""


class AttendanceValidationError(AttendanceError):
    """The request is missing something a person has to state."""


class AttendeeNotFound(AttendanceError):
    """No such attendee on this meeting."""


class AttendanceLockedError(AttendanceError):
    """The state refuses it: the meeting has not been held, or this person is on the list."""


class StaleAttendeeError(AttendanceError):
    """Someone else corrected this record since it was read."""


@dataclass(frozen=True)
class Attendee:
    id: str
    meeting_id: str
    #: None for a guest.
    board_member_id: str | None
    name: str
    attendance: str
    #: Above 1, it has been corrected.
    version: int
    recorded_by: str | None
    recorded_at: datetime


_SELECT = """
    SELECT a.id, a.meeting_id, a.board_member_id, COALESCE(m.full_name, a.guest_name) AS name,
           a.attendance, a.version, p.name AS recorded_by, a.recorded_at
      FROM meeting_attendee a
      LEFT JOIN board_member m ON m.id = a.board_member_id
      LEFT JOIN principal p ON p.id = a.recorded_by
"""


def _attendee(row: dict[str, Any]) -> Attendee:
    return Attendee(**row | {
        "id": str(row["id"]), "meeting_id": str(row["meeting_id"]),
        "board_member_id": str(row["board_member_id"]) if row["board_member_id"] else None,
    })


def _check(attendance: str) -> None:
    if attendance not in ATTENDANCE:
        raise AttendanceValidationError("Say whether they were in the room, online or absent.")


def list_attendees(meeting_id: str, *, workspace_id: str) -> list[Attendee]:
    """Everyone somebody has recorded, board members first."""
    meeting_uuid = uuid.UUID(str(meeting_id))
    with store.pg(workspace_id) as conn:
        if conn.execute("SELECT 1 FROM meeting WHERE id = %s", (meeting_uuid,)).fetchone() is None:
            raise MeetingNotFound(str(meeting_id))
        rows = conn.execute(
            f"{_SELECT} WHERE a.meeting_id = %s ORDER BY a.board_member_id IS NULL, name, a.id", (meeting_uuid,)
        ).fetchall()
    return [_attendee(r) for r in rows]


def record_attendee(
    meeting_id: str,
    attendance: str,
    *,
    board_member_id: str | None = None,
    guest_name: str | None = None,
    workspace_id: str,
    actor_principal_id: str,
) -> Attendee:
    """Say that one person came, or did not. One board member or one guest."""
    _check(attendance)
    guest = (guest_name or "").strip() or None
    if (board_member_id is None) == (guest is None):
        raise AttendanceValidationError("Choose a board member, or give a guest's name.")
    meeting_uuid = uuid.UUID(str(meeting_id))
    member_uuid = uuid.UUID(str(board_member_id)) if board_member_id else None

    with store.pg(workspace_id) as conn:
        meeting = conn.execute(
            "SELECT status, status = 'draft' OR (status = 'scheduled' AND scheduled_start > now()) AS ahead"
            "  FROM meeting WHERE id = %s FOR SHARE",
            (meeting_uuid,),
        ).fetchone()
        if meeting is None:
            raise MeetingNotFound(str(meeting_id))
        if meeting["status"] == "cancelled":
            raise AttendanceLockedError("This meeting was cancelled, so nobody attended it.")
        if meeting["ahead"]:
            raise AttendanceLockedError("This meeting has not been held yet.")
        # Someone who has since left the board may still have been at an old meeting.
        if member_uuid and conn.execute("SELECT 1 FROM board_member WHERE id = %s", (member_uuid,)).fetchone() is None:
            raise BoardMemberNotFound(str(board_member_id))
        row = conn.execute(
            """
            INSERT INTO meeting_attendee
                (workspace_id, meeting_id, board_member_id, guest_name, attendance, recorded_by)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            (workspace_id, meeting_uuid, member_uuid, guest, attendance, actor_principal_id),
        ).fetchone()
        if row is None:
            raise AttendanceLockedError("This person is already on the list. Correct that entry instead.")
        _audit(conn, row["id"], "recorded", meeting_uuid, attendance, workspace_id, actor_principal_id)
        return _attendee(conn.execute(f"{_SELECT} WHERE a.id = %s", (row["id"],)).fetchone())


def correct_attendee(
    meeting_id: str,
    attendee_id: str,
    *,
    expected_version: int,
    reason: str,
    attendance: str | None = None,
    guest_name: str | None = None,
    workspace_id: str,
    actor_principal_id: str,
) -> Attendee:
    """Put a wrong entry right. The old value, the author, the time and the reason are kept."""
    if attendance is not None:
        _check(attendance)
    if not reason or not reason.strip():
        raise AttendanceValidationError("Say why you are changing this.")
    a_uuid = uuid.UUID(str(attendee_id))
    with store.pg(workspace_id) as conn:
        before = conn.execute(
            "SELECT * FROM meeting_attendee WHERE id = %s AND meeting_id = %s FOR UPDATE",
            (a_uuid, uuid.UUID(str(meeting_id))),
        ).fetchone()
        if before is None:
            raise AttendeeNotFound(str(attendee_id))
        if before["version"] != expected_version:
            raise StaleAttendeeError("Someone else corrected this since you opened it.")
        if guest_name is not None and before["guest_name"] is None:
            raise AttendanceValidationError("A board member's name is changed on the People page.")
        after = {
            "attendance": attendance or before["attendance"],
            "guest_name": before["guest_name"] if guest_name is None else guest_name.strip(),
        }
        if after["guest_name"] == "":
            raise AttendanceValidationError("A guest needs a name.")
        moved = corrections.differences(before, after, list(after))
        if not moved:
            raise AttendanceValidationError("nothing was changed")
        try:
            conn.execute(
                "UPDATE meeting_attendee SET attendance = %s, guest_name = %s, version = version + 1 WHERE id = %s",
                (after["attendance"], after["guest_name"], a_uuid),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise AttendanceLockedError("Another guest on this list already has that name.") from exc
        corrections.record(
            conn, "attendee", a_uuid, moved, reason,
            actor_principal_id=actor_principal_id, workspace_id=workspace_id,
        )
        _audit(
            conn, a_uuid, "updated", before["meeting_id"], after["attendance"], workspace_id, actor_principal_id,
            changed_fields=sorted(moved),
        )
        return _attendee(conn.execute(f"{_SELECT} WHERE a.id = %s", (a_uuid,)).fetchone())


def attendee_history(meeting_id: str, attendee_id: str, *, workspace_id: str, clearance: int) -> corrections.History:
    a_uuid = uuid.UUID(str(attendee_id))
    with store.pg(workspace_id) as conn:
        if conn.execute(
            "SELECT 1 FROM meeting_attendee WHERE id = %s AND meeting_id = %s", (a_uuid, uuid.UUID(str(meeting_id)))
        ).fetchone() is None:
            raise AttendeeNotFound(str(attendee_id))
        return corrections.history(conn, "attendee", a_uuid, clearance)


def _audit(conn, attendee_id, action, meeting_id, attendance, workspace_id, actor_principal_id, **extra) -> None:
    # Ids only: a guest's name stays in the record itself.
    audit.record_audit_event(
        conn, aggregate_type="meeting_attendee", aggregate_id=attendee_id, action=action,
        actor_principal_id=actor_principal_id,
        payload={"meeting_id": str(meeting_id), "attendance": attendance, **extra}, workspace_id=workspace_id,
    )
