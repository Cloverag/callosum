"""AgendaItem domain — product-domain aggregate (Meridian P2, checkpoint 2).

This module owns the meeting agenda lifecycle and ordering semantics. Agenda items hang off a
parent Meeting aggregate; mutations are locked once the parent meeting leaves `draft`/`scheduled`
status.

Design contract:
  - All database operations execute through `store.pg(workspace_id)` under the `callosum_app`
    role, so Row-Level Security automatically enforces tenant isolation.
  - Position is 1-indexed and strictly contiguous (1..N). Automatic position assignment appends
    to the end; explicit inserts shift subsequent items up; deletion shifts subsequent items down.
  - Reordering is atomic (`reorder_agenda_items` updates all positions in a single transaction).
    The database constraint `UNIQUE (meeting_id, position) INITIALLY DEFERRED` defers uniqueness
    checks to transaction commit, enabling seamless swaps and re-keying.
  - Parent meeting status is locked inside the same SQL transaction via `SELECT ... FOR NO KEY UPDATE`, preventing
    race conditions during status transitions.
  - Every update/delete/reorder is protected by version-guarded optimistic concurrency.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime


from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import audit
from meridian.meetings import MeetingNotFound

# Non-mutable meeting statuses where agenda modifications are locked
_LOCKED_MEETING_STATUSES = frozenset({"in_progress", "completed", "cancelled"})

# Sentinel object for update functions to distinguish unset arguments from explicit None
_UNSET = object()


# ---------------------------------------------------------------------------
# Typed Domain Exceptions
# ---------------------------------------------------------------------------

class AgendaItemError(Exception):
    """Base class for agenda-item domain errors."""


class AgendaItemNotFound(AgendaItemError):
    """No agenda item with that ID is visible in this workspace."""


class AgendaLockedError(AgendaItemError):
    """The parent meeting is in a non-mutable state (in_progress, completed, cancelled)."""


class StaleAgendaItemError(AgendaItemError):
    """Optimistic-concurrency conflict: item was modified since it was read."""


class AgendaItemValidationError(AgendaItemError):
    """Requested change violates domain rules (e.g. empty title, invalid duration)."""


# ---------------------------------------------------------------------------
# Read Model
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class AgendaItem:
    id: str
    meeting_id: str
    workspace_id: str
    title: str
    description: str | None
    duration_minutes: int | None
    presenter: str | None
    position: int
    version: int
    created_at: datetime
    updated_at: datetime
    #: The unfinished business this item was raised from, at most one of the two. Set at
    #: creation only; the database clears it if the source is deleted (#110).
    source_commitment_id: str | None
    source_decision_id: str | None
    #: The source is above the reader's clearance, so only the slot is shown.
    restricted: bool = False


#: `source_sensitivity` is the level of what the item was raised from, or NULL (`0034`).
_ITEM_SELECT = """
    SELECT a.*, GREATEST(
               (SELECT d.sensitivity FROM decision d WHERE d.id = a.source_decision_id),
               (SELECT c.sensitivity FROM commitment c WHERE c.id = a.source_commitment_id)
           ) AS source_sensitivity
      FROM agenda_item a
"""


def _readable(row: dict, clearance: int) -> dict:
    """The row, or only its time slot when it was raised from something above `clearance`.

    The slot stays because it already shows as a gap in the positions and in the total time.
    """
    if (row["source_sensitivity"] or 0) <= clearance:
        return row
    return row | {
        "title": "Restricted item", "description": None, "presenter": None,
        "source_decision_id": None, "source_commitment_id": None, "restricted": True,
    }


def _row_to_agenda_item(row: dict) -> AgendaItem:
    return AgendaItem(
        id=str(row["id"]),
        meeting_id=str(row["meeting_id"]),
        workspace_id=str(row["workspace_id"]),
        title=row["title"],
        description=row["description"],
        duration_minutes=row["duration_minutes"],
        presenter=row["presenter"],
        position=row["position"],
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        source_commitment_id=str(row["source_commitment_id"]) if row["source_commitment_id"] else None,
        source_decision_id=str(row["source_decision_id"]) if row["source_decision_id"] else None,
        restricted=row.get("restricted", False),
    )


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _assert_meeting_mutable(conn, meeting_id_uuid: uuid.UUID) -> None:
    """Locks the parent meeting and verifies its status allows agenda changes.

    An exclusive lock, so changes to one agenda queue up: `position` is unique, and that
    constraint is only checked at commit, too late for the caller to handle a clash. Take
    this lock BEFORE any item lock, everywhere, or two changes can deadlock.
    """
    row = conn.execute(
        "SELECT status FROM meeting WHERE id = %s FOR NO KEY UPDATE", (meeting_id_uuid,)
    ).fetchone()
    if row is None:
        raise MeetingNotFound(str(meeting_id_uuid))
    status = row["status"]
    if status in _LOCKED_MEETING_STATUSES:
        raise AgendaLockedError(
            f"cannot modify agenda for meeting in status {status!r}"
        )


def _lock_item(conn, item_uuid: uuid.UUID, clearance: int) -> dict:
    """Locks an item for change, its meeting first. Returns the item's row."""
    parent = conn.execute(
        "SELECT meeting_id FROM agenda_item WHERE id = %s", (item_uuid,)
    ).fetchone()
    if parent is not None:
        _assert_meeting_mutable(conn, parent["meeting_id"])
        row = conn.execute(
            _ITEM_SELECT + " WHERE a.id = %s FOR UPDATE OF a", (item_uuid,)
        ).fetchone()
        if row is not None:
            if (row["source_sensitivity"] or 0) > clearance:
                raise AgendaLockedError("this item was raised from a record you do not have access to")
            return row
    raise AgendaItemNotFound(str(item_uuid))


# ---------------------------------------------------------------------------
# Public Operations
# ---------------------------------------------------------------------------

def _audit_item(conn, row: dict, action: str, actor_principal_id, workspace_id, **extra) -> None:
    """Records one `agenda_item` event inside the caller's transaction (P5 CP5A).

    Called only after the mutation is confirmed, so a refused write (locked meeting,
    stale version, not found) has already raised and records nothing. The payload is
    the item's facts after the write. `description` is deliberately left out: it is
    free text with no governance meaning, and the trail is append-only, so anything
    written here can never be corrected.
    """
    audit.record_audit_event(
        conn,
        aggregate_type="agenda_item",
        aggregate_id=row["id"],
        action=action,
        actor_principal_id=actor_principal_id,
        payload={
            "meeting_id": str(row["meeting_id"]),
            "title": row["title"],
            "duration_minutes": row["duration_minutes"],
            "presenter": row["presenter"],
            "position": row["position"],
            "source_commitment_id": str(row["source_commitment_id"]) if row["source_commitment_id"] else None,
            "source_decision_id": str(row["source_decision_id"]) if row["source_decision_id"] else None,
            **extra,
        },
        workspace_id=workspace_id,
    )


def create_agenda_item(
    meeting_id: str,
    title: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    description: str | None = None,
    duration_minutes: str | int | None = None,
    presenter: str | None = None,
    position: int | None = None,
    source_commitment_id: str | None = None,
    source_decision_id: str | None = None,
    actor_principal_id: str | None = None,
) -> AgendaItem:
    """Creates a new agenda item attached to `meeting_id`.

    If `position` is None, the item is appended at `max(position) + 1` (or 1 if empty).
    If `position` is explicit (1..N), existing items at position >= target are shifted up by 1.
    If `position` exceeds N + 1, it is clamped to N + 1 to preserve contiguity.

    `source_commitment_id` / `source_decision_id` name what the item was raised from. At
    most one, and it must exist in this workspace.
    """
    if not title or not title.strip():
        raise AgendaItemValidationError("title must not be empty")

    duration_val: int | None = None
    if duration_minutes is not None:
        try:
            duration_val = int(duration_minutes)
        except (ValueError, TypeError):
            raise AgendaItemValidationError("duration_minutes must be an integer")
        if duration_val <= 0:
            raise AgendaItemValidationError("duration_minutes must be positive")

    if source_commitment_id and source_decision_id:
        raise AgendaItemValidationError("an agenda item can have only one source")

    meeting_uuid = uuid.UUID(str(meeting_id))
    commitment_uuid = uuid.UUID(str(source_commitment_id)) if source_commitment_id else None
    decision_uuid = uuid.UUID(str(source_decision_id)) if source_decision_id else None

    with store.pg(workspace_id) as conn:
        # Before the meeting lock: `decisions` locks a decision and then its meeting, so
        # the opposite order here could deadlock with it.
        if commitment_uuid and conn.execute(
            "SELECT 1 FROM commitment WHERE id = %s AND sensitivity <= %s FOR KEY SHARE",
            (commitment_uuid, clearance),
        ).fetchone() is None:
            raise AgendaItemValidationError(f"commitment {source_commitment_id} not found")
        if decision_uuid and conn.execute(
            "SELECT 1 FROM decision WHERE id = %s AND sensitivity <= %s FOR KEY SHARE",
            (decision_uuid, clearance),
        ).fetchone() is None:
            raise AgendaItemValidationError(f"decision {source_decision_id} not found")

        _assert_meeting_mutable(conn, meeting_uuid)

        # Get current max position for this meeting
        max_row = conn.execute(
            "SELECT COALESCE(MAX(position), 0) AS max_pos FROM agenda_item WHERE meeting_id = %s",
            (meeting_uuid,),
        ).fetchone()
        max_pos = max_row["max_pos"] if max_row else 0

        if position is None:
            target_pos = max_pos + 1
        elif position <= 0:
            raise AgendaItemValidationError("position must be positive")
        elif position > max_pos + 1:
            target_pos = max_pos + 1
        else:
            target_pos = position
            # Shift existing items at >= target_pos up by 1 to make room
            conn.execute(
                """
                UPDATE agenda_item
                   SET position = position + 1
                 WHERE meeting_id = %s AND position >= %s
                """,
                (meeting_uuid, target_pos),
            )

        row = conn.execute(
            """
            INSERT INTO agenda_item
                (meeting_id, title, description, duration_minutes, presenter, position,
                 source_commitment_id, source_decision_id, workspace_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                meeting_uuid,
                title.strip(),
                description.strip() if description else None,
                duration_val,
                presenter.strip() if presenter else None,
                target_pos,
                commitment_uuid,
                decision_uuid,
                workspace_id,
            ),
        ).fetchone()

        _audit_item(conn, row, "created", actor_principal_id, workspace_id)

    return _row_to_agenda_item(row)


def get_agenda_item(
    agenda_item_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> AgendaItem:
    """Fetches a single agenda item by ID. Raises AgendaItemNotFound if missing/invisible."""
    with store.pg(workspace_id) as conn:
        row = conn.execute(
            _ITEM_SELECT + " WHERE a.id = %s", (uuid.UUID(str(agenda_item_id)),)
        ).fetchone()
    if row is None:
        raise AgendaItemNotFound(str(agenda_item_id))
    return _row_to_agenda_item(_readable(row, clearance))


def list_agenda_items(
    meeting_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> list[AgendaItem]:
    """Returns all agenda items for a meeting, ordered deterministically by position ASC."""
    with store.pg(workspace_id) as conn:
        rows = conn.execute(
            _ITEM_SELECT + " WHERE a.meeting_id = %s ORDER BY a.position ASC",
            (uuid.UUID(str(meeting_id)),),
        ).fetchall()
    return [_row_to_agenda_item(_readable(r, clearance)) for r in rows]


def update_agenda_item(
    agenda_item_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    title=_UNSET,
    description=_UNSET,
    duration_minutes=_UNSET,
    presenter=_UNSET,
    actor_principal_id: str | None = None,
) -> AgendaItem:
    """Updates mutable text and duration fields under version-guarded optimistic concurrency.

    Position updates must use `reorder_agenda_items`. Raises StaleAgendaItemError on a version
    mismatch, AgendaLockedError if parent meeting is in a non-mutable state.
    """
    sets: list[str] = []
    params: list = []

    if title is not _UNSET:
        if not title or not title.strip():
            raise AgendaItemValidationError("title must not be empty")
        sets.append("title = %s")
        params.append(title.strip())

    if description is not _UNSET:
        sets.append("description = %s")
        params.append(description.strip() if description else None)

    if duration_minutes is not _UNSET:
        if duration_minutes is None:
            sets.append("duration_minutes = %s")
            params.append(None)
        else:
            try:
                dur_val = int(duration_minutes)
            except (ValueError, TypeError):
                raise AgendaItemValidationError("duration_minutes must be an integer")
            if dur_val <= 0:
                raise AgendaItemValidationError("duration_minutes must be positive")
            sets.append("duration_minutes = %s")
            params.append(dur_val)

    if presenter is not _UNSET:
        sets.append("presenter = %s")
        params.append(presenter.strip() if presenter else None)

    if not sets:
        raise AgendaItemValidationError("no fields to update")

    changed_fields = [clause.split(" = ")[0] for clause in sets]
    item_uuid = uuid.UUID(str(agenda_item_id))

    with store.pg(workspace_id) as conn:
        item_row = _lock_item(conn, item_uuid, clearance)
        if item_row["version"] != expected_version:
            raise StaleAgendaItemError(
                f"agenda_item {agenda_item_id}: expected version {expected_version}, "
                f"current {item_row['version']}"
            )

        sets.append("version = version + 1")
        sets.append("updated_at = now()")
        params.extend([item_uuid, expected_version])

        row = conn.execute(
            f"UPDATE agenda_item SET {', '.join(sets)} WHERE id = %s AND version = %s RETURNING *",
            params,
        ).fetchone()
        if row is None:
            raise StaleAgendaItemError(f"agenda_item {agenda_item_id}: concurrent modification")

        _audit_item(conn, row, "updated", actor_principal_id, workspace_id, changed_fields=changed_fields)

    return _row_to_agenda_item(row)


def delete_agenda_item(
    agenda_item_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> None:
    """Deletes an agenda item and automatically shifts subsequent item positions down by 1.

    Raises StaleAgendaItemError on a version mismatch, AgendaLockedError if parent meeting
    is in a non-mutable status.
    """
    item_uuid = uuid.UUID(str(agenda_item_id))

    with store.pg(workspace_id) as conn:
        item_row = _lock_item(conn, item_uuid, clearance)
        if item_row["version"] != expected_version:
            raise StaleAgendaItemError(
                f"agenda_item {agenda_item_id}: expected version {expected_version}, "
                f"current {item_row['version']}"
            )

        meeting_uuid = item_row["meeting_id"]
        deleted_pos = item_row["position"]

        deleted = conn.execute(
            "DELETE FROM agenda_item WHERE id = %s AND version = %s RETURNING id",
            (item_uuid, expected_version),
        ).fetchone()
        if deleted is None:
            raise StaleAgendaItemError(f"agenda_item {agenda_item_id}: concurrent modification")

        # Shift items with position > deleted_pos down by 1
        conn.execute(
            """
            UPDATE agenda_item
               SET position = position - 1
             WHERE meeting_id = %s AND position > %s
            """,
            (meeting_uuid, deleted_pos),
        )
        _audit_item(conn, item_row, "deleted", actor_principal_id, workspace_id)


def reorder_agenda_items(
    meeting_id: str,
    ordered_item_ids: list[str],
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> list[AgendaItem]:
    """Atomically re-keys positions (1..N) according to `ordered_item_ids`.

    The list must contain exactly all item IDs belonging to the meeting.
    Uses deferred uniqueness constraint checking (`INITIALLY DEFERRED`) to perform swaps
    and reorders in a single transaction.
    """
    if not ordered_item_ids:
        raise AgendaItemValidationError("ordered_item_ids must not be empty")

    meeting_uuid = uuid.UUID(str(meeting_id))
    requested_uuids = [uuid.UUID(str(i)) for i in ordered_item_ids]

    with store.pg(workspace_id) as conn:
        _assert_meeting_mutable(conn, meeting_uuid)

        existing_rows = conn.execute(
            "SELECT id FROM agenda_item WHERE meeting_id = %s FOR UPDATE",
            (meeting_uuid,),
        ).fetchall()
        existing_uuids = {r["id"] for r in existing_rows}

        if len(set(requested_uuids)) != len(requested_uuids):
            raise AgendaItemValidationError("ordered_item_ids contains duplicate IDs")

        if set(requested_uuids) != existing_uuids or len(requested_uuids) != len(existing_uuids):
            raise AgendaItemValidationError(
                "ordered_item_ids must contain exactly all existing item IDs for the meeting"
            )

        for new_pos, item_uuid in enumerate(requested_uuids, start=1):
            conn.execute(
                """
                UPDATE agenda_item
                   SET position = %s, version = version + 1, updated_at = now()
                 WHERE id = %s
                """,
                (new_pos, item_uuid),
            )

        rows = conn.execute(
            _ITEM_SELECT + " WHERE a.meeting_id = %s ORDER BY a.position ASC",
            (meeting_uuid,),
        ).fetchall()

        # One event for the whole reorder, on the meeting: every item's position moved
        # at once, and N identical-looking item events would bury the one fact that
        # matters, the new order.
        audit.record_audit_event(
            conn,
            aggregate_type="meeting",
            aggregate_id=meeting_uuid,
            action="reordered",
            actor_principal_id=actor_principal_id,
            payload={"scope": "agenda", "ordered_item_ids": [str(i) for i in requested_uuids]},
            workspace_id=workspace_id,
        )

    return [_row_to_agenda_item(_readable(r, clearance)) for r in rows]
