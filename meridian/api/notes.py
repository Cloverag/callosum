"""Meeting notes and the review of what a model suggested from them (Meridian P6-A).

1:1 with `meridian/notes.py`. Reads are filtered by the caller's clearance. Writes need an
editor role (`deps.current_principal`).
"""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, status
from pydantic import BaseModel, ConfigDict, Field

from meridian import notes as domain
from meridian.api.deps import CurrentPrincipal
from meridian.api.later import after
from meridian.api.documents import MAX_RAW_TEXT_CHARS

router = APIRouter(prefix="/api/notes", tags=["notes"])


class NotesCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    meeting_id: uuid.UUID
    title: str = Field(max_length=500)
    raw_text: str = Field(min_length=1, max_length=MAX_RAW_TEXT_CHARS)
    #: Required with no default, for the reason `IntakeDocumentRequest` gives (#143).
    sensitivity: int
    #: Only `true` is accepted. The text goes to a model provider, so agreement comes first.
    consent_confirmed: Literal[True]
    consent_note: str = Field(min_length=1, max_length=1000)


class NotesCorrect(BaseModel):
    model_config = ConfigDict(extra="forbid")

    raw_text: str = Field(min_length=1, max_length=MAX_RAW_TEXT_CHARS)
    reason: str = Field(min_length=1, max_length=1000)


class NotesCreated(BaseModel):
    id: str


class SuggestionApprove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=2000)
    decision_id: uuid.UUID | None = None
    board_member_id: uuid.UUID | None = None
    #: Must be sent for an action. `null` means "no due date"; leaving it out is refused.
    due_date: dt.date | None = None
    stance: Literal["SUPPORTED", "OPPOSED"] | None = None
    reason: str | None = Field(default=None, max_length=1000)


class SuggestionReject(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(default=None, max_length=1000)


@router.get("")
def list_notes(principal: CurrentPrincipal, meeting_id: uuid.UUID | None = None) -> domain.NoteList:
    """Notes and their suggestions, with a count of the notes above the caller's clearance."""
    return domain.list_notes(
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        meeting_id=str(meeting_id) if meeting_id else None,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def add_notes(body: NotesCreate, principal: CurrentPrincipal, background: BackgroundTasks) -> NotesCreated:
    """File a meeting's notes. Suggestions appear on `GET /api/notes` once a model has read them."""
    return NotesCreated(id=domain.add_notes(
        str(body.meeting_id),
        body.title,
        body.raw_text,
        sensitivity=body.sensitivity,
        consent_note=body.consent_note,
        author_clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
    ))


@router.post("/{note_id}/correct", status_code=status.HTTP_201_CREATED)
def correct_notes(
    note_id: uuid.UUID, body: NotesCorrect, principal: CurrentPrincipal, background: BackgroundTasks
) -> NotesCreated:
    """Put notes right. The old ones stay on file; the answer is the id of the corrected ones."""
    return NotesCreated(id=domain.correct_notes(
        str(note_id),
        body.raw_text,
        reason=body.reason,
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
    ))


@router.post("/{note_id}/retry", status_code=status.HTTP_204_NO_CONTENT)
def retry_notes(note_id: uuid.UUID, principal: CurrentPrincipal, background: BackgroundTasks) -> None:
    """Read again the parts of the notes the model could not read."""
    domain.retry_notes(
        str(note_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
    )


@router.post("/suggestions/{suggestion_id}/approve")
def approve_suggestion(
    suggestion_id: uuid.UUID, body: SuggestionApprove, principal: CurrentPrincipal
) -> domain.Suggestion:
    """Record one suggestion, as edited. The only route from a suggestion to the board's record."""
    confirmed = {"due_date": body.due_date} if "due_date" in body.model_fields_set else {}
    return domain.approve_suggestion(
        str(suggestion_id),
        body.text,
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        decision_id=str(body.decision_id) if body.decision_id else None,
        board_member_id=str(body.board_member_id) if body.board_member_id else None,
        stance=body.stance,
        reason=body.reason,
        **confirmed,
    )


@router.post("/suggestions/{suggestion_id}/reject")
def reject_suggestion(
    suggestion_id: uuid.UUID, body: SuggestionReject, principal: CurrentPrincipal
) -> domain.Suggestion:
    """Turn one suggestion down. It stays on file."""
    return domain.reject_suggestion(
        str(suggestion_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        reason=body.reason,
    )
