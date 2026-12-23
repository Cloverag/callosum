"""Audit Event domain — structured institutional memory audit trail (Meridian P2, checkpoint 8).

This module owns the immutable historical log of operations performed across all Meridian
domain aggregate roots (meetings, decisions, board packs, minutes, board members, resolutions,
commitments).

Design contract:
  - `record_audit_event()` executes inside the caller's open Postgres transaction (`conn`)
    to guarantee atomic commit/rollback alongside the domain aggregate mutation.
  - Immutability: `audit_event` rows are append-only. There is NO `update` or `delete` path,
    and DB privileges (`UPDATE, DELETE`) are revoked from `callosum_app`.
  - `list_audit_events()` executes through `store.pg(workspace_id)` under the `callosum_app`
    role so Row-Level Security automatically enforces tenant isolation.
"""

import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import psycopg

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID


class AuditValidationError(ValueError):
    """Raised when an invalid aggregate type, action, UUID, or payload is supplied."""


class ActorNotInWorkspace(AuditValidationError):
    """The actor holds no active membership in the workspace being written to.

    Deliberately conflates "no such principal" with "not a member here", the same way
    `identity.PrincipalNotFound` does: telling the two apart would confirm whether a
    principal id is real to a caller who cannot read the directory, which is a
    membership oracle.
    """


# Recognized aggregate root types in Meridian P2
AGGREGATE_TYPES = frozenset(
    {
        "meeting",
        "agenda_item",
        "document",
        "decision",
        "board_pack",
        "minutes",
        "board_member",
        "resolution",
        "commitment",
        "audit",
        # Widened in 0027_membership_role_and_audit for #166's membership route
        # (not yet built — no route or record_audit_event call in this branch
        # uses this value yet). See that migration's docstring.
        "membership",
        # A grant filed by a non-approver, awaiting a founder/admin signature (#225,
        # migration 0031). A separate aggregate from `membership` on purpose: a request
        # is not a membership, and the two answer different questions of the trail —
        # "how did this person get access" versus "what happened to request X".
        "membership_request",
        # Meeting notes with their consent record, and what the model suggested from them
        # (P6-A, migration 0033).
        "meeting_note",
        "note_suggestion",
    }
)

# Recognized action types
ACTIONS = frozenset(
    {
        "created",
        "updated",
        "status_changed",
        "superseded",
        "published",
        "deleted",
        "voted",
        "reordered",
        "item_added",
        "item_removed",
        "recorded",
        # Intake refused a submission whose content is already filed in this
        # workspace. Recorded for EVERY duplicate, not only the ones the actor could
        # not have read — see ADR-016. If only the hidden collisions were logged, the
        # presence of a row would itself be the disclosure the audit exists to make
        # visible, and the audit trail would become a second copy of the oracle.
        "intake_duplicate_refused",
        # A pending request was signed off, or refused, by a founder/admin (#225,
        # migration 0031). Generic rather than membership-specific — `aggregate_type`
        # already says which queue — so the `proposed_change` review queue can reuse
        # them rather than inventing a parallel pair.
        "approved",
        "rejected",
    }
)


@dataclass(frozen=True)
class AuditEvent:
    id: uuid.UUID
    workspace_id: uuid.UUID
    actor_principal_id: uuid.UUID | None
    aggregate_type: str
    aggregate_id: uuid.UUID
    action: str
    payload: dict[str, Any]
    created_at: datetime


def _row_to_audit_event(row: dict[str, Any]) -> AuditEvent:
    payload = row["payload"]
    if isinstance(payload, str):
        payload = json.loads(payload)
    elif payload is None:
        payload = {}

    return AuditEvent(
        id=row["id"],
        workspace_id=row["workspace_id"],
        actor_principal_id=row["actor_principal_id"],
        aggregate_type=row["aggregate_type"],
        aggregate_id=row["aggregate_id"],
        action=row["action"],
        payload=payload,
        created_at=row["created_at"],
    )


def record_audit_event(
    conn: psycopg.Connection,
    *,
    aggregate_type: str,
    aggregate_id: uuid.UUID | str,
    action: str,
    actor_principal_id: uuid.UUID | str | None = None,
    payload: dict[str, Any] | None = None,
    workspace_id: uuid.UUID | str = DEFAULT_WORKSPACE_ID,
) -> AuditEvent:
    """Record an append-only audit event inside the caller's open database transaction.

    This function MUST run within the domain aggregate mutation transaction (`conn`) to guarantee
    atomicity: if the domain mutation rolls back, the audit record is also rolled back.
    """
    if not aggregate_type or aggregate_type not in AGGREGATE_TYPES:
        raise AuditValidationError(
            f"Invalid aggregate_type '{aggregate_type}'. Must be one of {sorted(AGGREGATE_TYPES)}"
        )

    if not action or action not in ACTIONS:
        raise AuditValidationError(
            f"Invalid action '{action}'. Must be one of {sorted(ACTIONS)}"
        )

    try:
        agg_uuid = uuid.UUID(str(aggregate_id)) if not isinstance(aggregate_id, uuid.UUID) else aggregate_id
    except (ValueError, TypeError, AttributeError) as exc:
        raise AuditValidationError(f"Invalid aggregate_id: '{aggregate_id}'") from exc

    actor_uuid = None
    if actor_principal_id is not None:
        try:
            actor_uuid = (
                uuid.UUID(str(actor_principal_id))
                if not isinstance(actor_principal_id, uuid.UUID)
                else actor_principal_id
            )
        except (ValueError, TypeError, AttributeError) as exc:
            raise AuditValidationError(f"Invalid actor_principal_id: '{actor_principal_id}'") from exc

    try:
        ws_uuid = uuid.UUID(str(workspace_id)) if not isinstance(workspace_id, uuid.UUID) else workspace_id
    except (ValueError, TypeError, AttributeError) as exc:
        raise AuditValidationError(f"Invalid workspace_id: '{workspace_id}'") from exc

    # The workspace half of the actor reference, which the foreign key cannot carry.
    #
    # `actor_principal_id REFERENCES principal(id)` is validated as the table owner,
    # which bypasses RLS — so it proves the principal exists but not that they belong
    # here. Reproduced before this check existed: an audit row in workspace A
    # successfully named a principal whose only membership was in workspace B, which
    # would have attributed an action to someone who was never in that workspace, in a
    # table that cannot be corrected afterwards.
    #
    # The composite-FK fix used by 0012/0014/0015 is unavailable: `principal` has no
    # `workspace_id` column. So this falls back to the RLS-scoped existence check that
    # `add_pack_item` uses — a real defence, by convention rather than construction.
    #
    # The JOIN is what enforces it: `membership` is RLS-scoped to the caller's
    # workspace, so a principal outside it simply produces no row.
    if actor_uuid is not None:
        member = conn.execute(
            """
            SELECT 1
              FROM principal p
              JOIN membership m ON m.principal_id = p.id
             WHERE p.id = %s
               AND m.workspace_id = %s
               AND m.active
             LIMIT 1
            """,
            (actor_uuid, str(ws_uuid)),
        ).fetchone()
        if member is None:
            raise ActorNotInWorkspace(str(actor_principal_id))

    payload_json = json.dumps(payload or {})

    row = conn.execute(
        """
        INSERT INTO audit_event
            (workspace_id, actor_principal_id, aggregate_type, aggregate_id, action, payload)
        VALUES (%s, %s, %s, %s, %s, %s::jsonb)
        RETURNING id, workspace_id, actor_principal_id, aggregate_type, aggregate_id, action, payload, created_at
        """,
        (str(ws_uuid), str(actor_uuid) if actor_uuid else None, aggregate_type, agg_uuid, action, payload_json),
    ).fetchone()

    return _row_to_audit_event(row)


def list_audit_events(
    *,
    aggregate_type: str | None = None,
    aggregate_id: uuid.UUID | str | None = None,
    actor_principal_id: uuid.UUID | str | None = None,
    action: str | None = None,
    limit: int = 50,
    offset: int = 0,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> list[AuditEvent]:
    """Retrieve tenant-isolated audit log entries.

    Executes through `store.pg(workspace_id)` under the `callosum_app` role so Postgres
    Row-Level Security automatically enforces workspace isolation.
    """
    if limit <= 0:
        raise AuditValidationError(f"limit must be positive, got {limit}")
    if limit > 500:
        raise AuditValidationError(f"limit cannot exceed 500, got {limit}")
    if offset < 0:
        raise AuditValidationError(f"offset cannot be negative, got {offset}")

    conditions = []
    params: list[Any] = []

    if aggregate_type is not None:
        if aggregate_type not in AGGREGATE_TYPES:
            raise AuditValidationError(f"Invalid aggregate_type '{aggregate_type}' filter")
        conditions.append("aggregate_type = %s")
        params.append(aggregate_type)

    if aggregate_id is not None:
        try:
            agg_uuid = uuid.UUID(str(aggregate_id)) if not isinstance(aggregate_id, uuid.UUID) else aggregate_id
        except (ValueError, TypeError, AttributeError) as exc:
            raise AuditValidationError(f"Invalid aggregate_id filter: '{aggregate_id}'") from exc
        conditions.append("aggregate_id = %s")
        params.append(agg_uuid)

    if actor_principal_id is not None:
        try:
            actor_uuid = (
                uuid.UUID(str(actor_principal_id))
                if not isinstance(actor_principal_id, uuid.UUID)
                else actor_principal_id
            )
        except (ValueError, TypeError, AttributeError) as exc:
            raise AuditValidationError(f"Invalid actor_principal_id filter: '{actor_principal_id}'") from exc
        conditions.append("actor_principal_id = %s")
        params.append(actor_uuid)

    if action is not None:
        if action not in ACTIONS:
            raise AuditValidationError(f"Invalid action '{action}' filter")
        conditions.append("action = %s")
        params.append(action)

    where_clause = ""
    if conditions:
        where_clause = "WHERE " + " AND ".join(conditions)

    sql = f"""
        SELECT id, workspace_id, actor_principal_id, aggregate_type, aggregate_id, action, payload, created_at
          FROM audit_event
        {where_clause}
      ORDER BY created_at DESC, id DESC
         LIMIT %s OFFSET %s
    """
    params.extend([limit, offset])

    with store.pg(workspace_id=workspace_id) as conn:
        rows = conn.execute(sql, tuple(params)).fetchall()

    return [_row_to_audit_event(r) for r in rows]


def get_audit_event(
    event_id: uuid.UUID | str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> AuditEvent | None:
    """Fetch a single audit event by ID within tenant RLS scope."""
    try:
        e_uuid = uuid.UUID(str(event_id)) if not isinstance(event_id, uuid.UUID) else event_id
    except (ValueError, TypeError, AttributeError) as exc:
        raise AuditValidationError(f"Invalid event_id: '{event_id}'") from exc

    with store.pg(workspace_id=workspace_id) as conn:
        row = conn.execute(
            """
            SELECT id, workspace_id, actor_principal_id, aggregate_type, aggregate_id, action, payload, created_at
              FROM audit_event
             WHERE id = %s
            """,
            (e_uuid,),
        ).fetchone()

    return _row_to_audit_event(row) if row else None
