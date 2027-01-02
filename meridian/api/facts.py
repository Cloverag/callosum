"""The review of facts read from documents, 1:1 with `meridian/facts.py` (P4).

Reads are filtered by the caller's clearance. Writes need an editor role
(`deps.current_principal`).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, status
from pydantic import BaseModel, ConfigDict, Field

from meridian import facts as domain
from meridian.api.deps import CurrentPrincipal
from meridian.api.later import after

router = APIRouter(prefix="/api/facts", tags=["facts"])


class FactReview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(None, max_length=1000)


class FactsToApprove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    fact_ids: list[uuid.UUID] = Field(min_length=1, max_length=domain.PAGE)


@router.get("")
def list_facts(principal: CurrentPrincipal) -> domain.FactQueue:
    """Facts waiting for approval, with a count of those above the caller's clearance."""
    return domain.list_facts(clearance=principal.clearance, workspace_id=principal.workspace_id)


@router.get("/rejected")
def list_rejected(principal: CurrentPrincipal) -> domain.RejectedFacts:
    """Facts a person turned down, newest first."""
    return domain.list_rejected(clearance=principal.clearance, workspace_id=principal.workspace_id)


@router.post("/approve")
def approve_facts(
    payload: FactsToApprove, principal: CurrentPrincipal, background: BackgroundTasks
) -> domain.ApprovedFacts:
    """Put the facts a person ticked into institutional memory. What could not be approved comes back with the reason."""
    return domain.approve_facts(
        [str(i) for i in payload.fact_ids],
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
    )


@router.post("/{fact_id}/approve", status_code=status.HTTP_204_NO_CONTENT)
def approve_fact(
    fact_id: uuid.UUID, principal: CurrentPrincipal, background: BackgroundTasks, payload: FactReview | None = None
) -> None:
    """Put one fact into institutional memory."""
    domain.approve_fact(
        str(fact_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
        reason=payload.reason if payload else None,
    )


@router.post("/{fact_id}/reject", status_code=status.HTTP_204_NO_CONTENT)
def reject_fact(fact_id: uuid.UUID, principal: CurrentPrincipal, payload: FactReview | None = None) -> None:
    """Turn one fact down. It stays on file."""
    domain.reject_fact(
        str(fact_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        reason=payload.reason if payload else None,
    )


@router.post("/{fact_id}/return", status_code=status.HTTP_204_NO_CONTENT)
def return_fact(fact_id: uuid.UUID, principal: CurrentPrincipal) -> None:
    """Make a rejected fact wait for review again."""
    domain.return_fact(
        str(fact_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )
