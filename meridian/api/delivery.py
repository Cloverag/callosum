"""Reminders and tasks a person confirmed (P8). Every write needs an editor, through `CurrentPrincipal`."""

import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, status
from pydantic import BaseModel, ConfigDict

from meridian import delivery as domain
from meridian.api.deps import CurrentPrincipal
from meridian.api.later import after

router = APIRouter(prefix="/api/deliveries", tags=["deliveries"])


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    commitment_id: uuid.UUID
    kind: Literal["reminder", "task"]


class ConfirmRequest(PreviewRequest):
    recipient: str
    subject: str
    body: str


def _who(principal) -> dict:
    return {"clearance": principal.clearance, "workspace_id": principal.workspace_id}


@router.get("/channels")
def get_channels(principal: CurrentPrincipal) -> dict:
    return domain.channels(principal.workspace_id)


@router.post("/preview")
def preview(payload: PreviewRequest, principal: CurrentPrincipal) -> domain.Words:
    return domain.preview(str(payload.commitment_id), payload.kind, **_who(principal))


@router.post("", status_code=status.HTTP_201_CREATED)
def confirm(payload: ConfirmRequest, principal: CurrentPrincipal, later: BackgroundTasks) -> domain.Delivery:
    made = domain.confirm(
        str(payload.commitment_id), payload.kind,
        domain.Words(payload.recipient, payload.subject, payload.body),
        actor_principal_id=str(principal.id), **_who(principal),
    )
    after(later)(domain.send, made.id, principal.workspace_id)
    return made


@router.post("/{delivery_id}/retry")
def retry(delivery_id: uuid.UUID, principal: CurrentPrincipal, later: BackgroundTasks) -> domain.Delivery:
    queued = domain.retry(str(delivery_id), actor_principal_id=str(principal.id), **_who(principal))
    after(later)(domain.send, queued.id, principal.workspace_id)
    return queued


@router.post("/{delivery_id}/cancel")
def cancel(delivery_id: uuid.UUID, principal: CurrentPrincipal) -> domain.Delivery:
    return domain.cancel(str(delivery_id), actor_principal_id=str(principal.id), **_who(principal))
