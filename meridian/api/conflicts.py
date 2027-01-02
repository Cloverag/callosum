"""Entity Conflict review endpoints (Meridian P2, H-15).

Exposes entity conflict detection queue and human approval/rejection actions.
All operations execute under RLS and log audit events.
"""

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query, status
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, Field

from callosum import conflicts as engine_conflicts
from callosum import graph, store
from meridian import audit
from meridian.api import deps

router = APIRouter(prefix="/api/conflicts", tags=["conflicts"])


class ConflictResponse(BaseModel):
    id: str
    name_a: str
    type_a: str
    name_b: str
    type_b: str
    similarity: float
    quote_a: str | None = None
    quote_b: str | None = None
    sensitivity: int
    status: str = "pending"
    #: Rendered by the conflict card ("Detected {date}") and declared on
    #: `EntityConflict` in `frontend/src/lib/api.ts`. It was selected by the query
    #: below and then dropped from the response, so the card has been formatting
    #: `new Date(undefined)` for as long as it has existed.
    created_at: datetime


#: The row has a level of its own, set when the two names were compared. A document closed at that very moment
#: would leave it too low, with the words of the passage in it, so the passages are asked as well.
_BOTH_READABLE = (
    "NOT EXISTS (SELECT 1 FROM chunk c WHERE c.id IN (entity_conflict.chunk_id_a, entity_conflict.chunk_id_b)"
    " AND c.sensitivity > %s)"
)


def _assert_readable(conn, conflict_id: uuid.UUID, clearance: int) -> None:
    if not conn.execute(
        f"SELECT 1 FROM entity_conflict WHERE id = %s AND {_BOTH_READABLE}", (conflict_id, clearance)
    ).fetchone():
        raise ValueError(f"No pending entity conflict: {conflict_id}")


@router.get("", response_model=list[ConflictResponse])
def list_conflicts(
    principal: deps.CurrentPrincipal,
    status: str = Query("pending", description="Filter by conflict status (pending, approved, rejected)"),
    similarity_min: float = Query(0.0, description="Minimum similarity score (0.0 to 1.0)"),
) -> list[dict[str, Any]]:
    """List entity conflicts for the selected workspace."""
    rows = store.read(
        principal.workspace_id,
        (
            f"""
            SELECT id, name_a, type_a, name_b, type_b,
                   similarity, quote_a, quote_b, sensitivity, status, created_at
              FROM entity_conflict
             WHERE status = %s AND similarity >= %s AND sensitivity <= %s AND {_BOTH_READABLE}
             ORDER BY similarity DESC, created_at ASC
             LIMIT 100
            """,
            (status, similarity_min, principal.clearance, principal.clearance),
        ),
    )[0].fetchall()

    return [
        {
            "id": str(r["id"]),
            "name_a": r["name_a"],
            "type_a": r["type_a"],
            "name_b": r["name_b"],
            "type_b": r["type_b"],
            "similarity": float(r["similarity"]),
            "quote_a": r["quote_a"],
            "quote_b": r["quote_b"],
            "sensitivity": r["sensitivity"],
            "status": r["status"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


@router.post("/{conflict_id}/approve")
def approve_conflict(
    conflict_id: uuid.UUID,
    principal: deps.CurrentPrincipal,
) -> dict[str, Any]:
    """Approve an entity conflict, creating an ALIAS_OF graph edge."""
    # `store.neo()` builds a NEW driver, with its own connection pool, on every
    # call — the CLI callers are one-shot processes, so nothing there ever had to
    # close one. A request handler is not, so the driver is scoped to the request.
    #
    # `wait=2.0` rather than the 60s default. That default is sized for a CLI run
    # straight after `docker compose up`, where a fresh container takes 20-30s to
    # accept Bolt. On an HTTP handler it means a Neo4j outage holds a worker for a
    # full minute before failing — the request is already lost by then, and the
    # only thing the wait buys is one fewer worker to serve everyone else.
    try:
        with store.neo(wait=2.0) as driver, store.pg(principal.workspace_id) as conn:
            _assert_readable(conn, conflict_id, principal.clearance)
            change_id = engine_conflicts.approve_conflict(
                conn, driver, conflict_id, reviewer_id=principal.id,
                clearance=principal.clearance,
            )
            audit.record_audit_event(
                conn,
                aggregate_type="audit",
                aggregate_id=conflict_id,
                action="status_changed",
                actor_principal_id=principal.id,
                payload={"status": "approved", "change_id": str(change_id)},
                workspace_id=principal.workspace_id,
            )
    except (DriverError, Neo4jError, OSError) as exc:
        raise graph.GraphStoreError(
            "Institutional memory is not available right now. Nothing was approved. Try again later."
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "detail": "Not available to you."},
        ) from exc

    return {"id": str(conflict_id), "status": "approved", "change_id": str(change_id)}


@router.post("/{conflict_id}/reject")
def reject_conflict(
    conflict_id: uuid.UUID,
    principal: deps.CurrentPrincipal,
) -> dict[str, Any]:
    """Reject an entity conflict, marking the entities as distinct."""
    try:
        with store.pg(principal.workspace_id) as conn:
            _assert_readable(conn, conflict_id, principal.clearance)
            engine_conflicts.reject_conflict(
                conn, conflict_id, reviewer_id=principal.id,
                clearance=principal.clearance,
            )
            audit.record_audit_event(
                conn,
                aggregate_type="audit",
                aggregate_id=conflict_id,
                action="status_changed",
                actor_principal_id=principal.id,
                payload={"status": "rejected"},
                workspace_id=principal.workspace_id,
            )
    except ValueError as exc:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "detail": "Not available to you."},
        ) from exc

    return {"id": str(conflict_id), "status": "rejected"}
