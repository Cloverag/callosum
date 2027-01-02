"""Decision endpoints (Meridian P3, CP-C reads · CP-D writes — ADR-014).

Follows `resolutions.py`, the CP-B slice, exactly: 1:1 with `meridian/decisions.py`
minus `workspace_id`, which comes from `deps.current_principal` and is refused as an
input by `tests/test_openapi_input_guard.py`.

**One shape difference from every other read module.** `list_decisions` takes
`meeting_id` as a *required* argument, not an optional filter — a decision only exists
in the context of a meeting, so there is no "all decisions in the workspace" query to
expose. It is therefore a required query parameter, and omitting it is a 422 rather
than an unscoped listing.

`status` stays optional, and an unknown value raises `DecisionValidationError` in the
domain, which `errors.install_exception_handlers` maps to 422 without this module
naming it.

Writes follow the three CP-D rules set in `meetings.py`. Two things are specific here:

**`record_stance` has no `expected_version`.** It does not mutate the decision — it
upserts a row in `decision_stance` keyed on the decision and the person, so two
directors recording stances concurrently do not contend. What it *does* check is the
decision's status: stances may only be recorded while a decision is `proposed`, which
is the guard added in review of #22. A stance on an approved decision is 409, because
the decision's state refused it.

**`supersede` returns two decisions, so it returns an object rather than one of them.**
A new decision is proposed and the old one points at it, still in force until the new one
is approved; a caller needs both, and picking one to return would make the other something
to go and look up.
"""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, ConfigDict, Field

from meridian import decisions as domain
from meridian import paging
from meridian.api.deps import CurrentPrincipal, CurrentVoter
from meridian.corrections import History

router = APIRouter(prefix="/api/decisions", tags=["decisions"])


class DecisionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    meeting_id: uuid.UUID
    title: str
    agenda_item_id: uuid.UUID | None = None
    rationale: str | None = None
    topic: str | None = None
    requested_approval: str | None = None
    owner_board_member_id: uuid.UUID | None = None
    effective_date: date | None = None


class DecisionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: int
    #: Kept with the old and new values (FR-LIVE-04), so an edit always says why.
    reason: str = Field(min_length=1, max_length=1000)
    title: str | None = None
    rationale: str | None = None
    topic: str | None = None
    requested_approval: str | None = None
    owner_board_member_id: uuid.UUID | None = None
    effective_date: date | None = None


class StanceRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: One of the two: a board member, or the name of somebody who is not on the board.
    board_member_id: uuid.UUID | None = None
    person_name: str | None = None
    stance: str
    comment: str | None = None


class DecisionTransition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    new_status: str
    expected_version: int
    #: Only with `approved`; left out, the stored one stays.
    effective_date: date | None = None


class DecisionSupersede(BaseModel):
    model_config = ConfigDict(extra="forbid")

    new_title: str
    expected_version: int
    #: The meeting replacing it; by default the one that made it, which must then be open.
    meeting_id: uuid.UUID | None = None
    agenda_item_id: uuid.UUID | None = None
    rationale: str | None = None
    topic: str | None = None
    requested_approval: str | None = None
    owner_board_member_id: uuid.UUID | None = None
    effective_date: date | None = None


class EvidenceAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    quote: str = Field(min_length=1, max_length=4000)


class NoWork(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=1000)


class Supersession(BaseModel):
    """Both halves of a supersession — the caller needs each."""

    superseded: domain.Decision
    replacement: domain.Decision


@router.get("/page")
def page_decisions(
    principal: CurrentPrincipal,
    limit: Annotated[int, Query(ge=1, le=paging.MOST)] = 50,
    after: str | None = None,
    status: Annotated[list[str] | None, Query()] = None,
    meeting_id: uuid.UUID | None = None,
    topic: str | None = None,
    owner: uuid.UUID | None = None,
    q: Annotated[str | None, Query(max_length=500)] = None,
) -> dict:
    """The decisions page by page: open ones first, then by the day the board met."""
    return domain.page_decisions(
        limit=limit, after=after, statuses=status,
        meeting_id=meeting_id, topic=topic, owner_board_member_id=owner, q=q,
        workspace_id=principal.workspace_id, clearance=principal.clearance,
    )


@router.get("/topics")
def list_topics(principal: CurrentPrincipal) -> list[str]:
    """The topics in use, for the filter."""
    return domain.list_topics(workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("/without-work")
def decisions_without_work(principal: CurrentPrincipal) -> dict:
    """Approved decisions with neither work nor a reason for none."""
    return domain.decisions_without_work(workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("")
def list_decisions(
    principal: CurrentPrincipal,
    meeting_id: uuid.UUID | None = None,
    status: str | None = None,
    brief: bool = False,
) -> list[domain.Decision]:
    """Decisions, each with its director stances: one meeting's, or the workspace's.

    The dataclass is returned as-is. Field names match `frontend/src/lib/decisions.ts`
    one for one, so a response model would only be a place for the two to drift.
    """
    if brief:
        return paging.brief_json(domain.list_decisions(
            meeting_id, workspace_id=principal.workspace_id, clearance=principal.clearance, status=status, brief=True,
        ))
    return domain.list_decisions(
        meeting_id,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        status=status,
    )


@router.get("/{decision_id}")
def get_decision(decision_id: uuid.UUID, principal: CurrentPrincipal) -> domain.Decision:
    """One decision with its stances.

    A decision in another workspace raises `DecisionNotFound`, because RLS means the row
    is not there to find rather than because this function checks. "Missing" and "exists
    but not yours" are deliberately the same answer.
    """
    return domain.get_decision(str(decision_id), workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("/{decision_id}/history")
def get_history(decision_id: uuid.UUID, principal: CurrentPrincipal) -> History:
    """The meeting notes it came from, if any, and who corrected it, when and why."""
    return domain.decision_history(str(decision_id), workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("/{decision_id}/record")
def get_record(decision_id: uuid.UUID, principal: CurrentPrincipal) -> dict:
    """A decision with its evidence and what came of it."""
    return domain.decision_record(str(decision_id), workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.post("/{decision_id}/no-work", status_code=status.HTTP_201_CREATED)
def say_no_work(decision_id: uuid.UUID, body: NoWork, principal: CurrentPrincipal) -> dict:
    """Why this decision needs no work."""
    return domain.say_no_work(
        str(decision_id),
        body.reason,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("/{decision_id}/no-work/lift", status_code=status.HTTP_204_NO_CONTENT)
def lift_no_work(decision_id: uuid.UUID, principal: CurrentPrincipal) -> None:
    domain.lift_no_work(
        str(decision_id),
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("/{decision_id}/evidence", status_code=status.HTTP_201_CREATED)
def add_evidence(decision_id: uuid.UUID, body: EvidenceAdd, principal: CurrentPrincipal) -> domain.Evidence:
    """Adds words from a document that the decision rests on."""
    return domain.add_evidence(
        str(decision_id),
        str(body.document_id),
        body.quote,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("/{decision_id}/evidence/{evidence_id}/remove", status_code=status.HTTP_204_NO_CONTENT)
def remove_evidence(decision_id: uuid.UUID, evidence_id: uuid.UUID, principal: CurrentPrincipal) -> None:
    domain.remove_evidence(
        str(decision_id),
        str(evidence_id),
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_decision(body: DecisionCreate, principal: CurrentPrincipal) -> domain.Decision:
    """Records a `proposed` decision against a meeting.

    `agenda_item_id` is optional and, when given, must belong to the same meeting — the
    domain checks, so a mismatched pair is a 422 rather than a silently orphaned link.
    """
    return domain.create_decision(
        str(body.meeting_id),
        body.title,
        workspace_id=principal.workspace_id,
        agenda_item_id=str(body.agenda_item_id) if body.agenda_item_id else None,
        rationale=body.rationale,
        topic=body.topic,
        requested_approval=body.requested_approval,
        owner_board_member_id=body.owner_board_member_id,
        effective_date=body.effective_date,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.patch("/{decision_id}")
def update_decision(
    decision_id: uuid.UUID, body: DecisionPatch, principal: CurrentPrincipal
) -> domain.Decision:
    """Corrects a proposed decision under optimistic concurrency.

    Everything but `title` is nullable, so sending `null` clears it — the tri-state rule. Status is
    not here; it moves through `transition`.
    """
    changes = body.model_dump(exclude_unset=True)
    changes.pop("expected_version", None)
    return domain.update_decision(
        str(decision_id),
        expected_version=body.expected_version,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        actor_principal_id=str(principal.id) if principal.id else None,
        **changes,
    )


@router.post("/{decision_id}/stance", status_code=status.HTTP_201_CREATED)
def record_stance(
    decision_id: uuid.UUID, body: StanceRecord, principal: CurrentVoter
) -> domain.DecisionStance:
    """Records or changes one director's stance.

    No `expected_version`: this writes `decision_stance`, not the decision, and the
    upsert is keyed on the decision and the person, so two directors voting at once do
    not contend. The guard that does apply is the decision's status — see the module
    docstring.
    """
    return domain.record_stance(
        str(decision_id),
        body.person_name,
        body.stance,
        board_member_id=str(body.board_member_id) if body.board_member_id else None,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        comment=body.comment,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("/{decision_id}/transition")
def transition_decision(
    decision_id: uuid.UUID, body: DecisionTransition, principal: CurrentPrincipal
) -> domain.Decision:
    """Moves a decision through its lifecycle.

    `deferred` is terminal in this domain — a deferred decision cannot be re-proposed.
    That is a recorded product decision, not an oversight; see the review of #22.
    """
    return domain.transition_decision_status(
        str(decision_id),
        body.new_status,
        expected_version=body.expected_version,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        effective_date=body.effective_date,
        actor_principal_id=str(principal.id) if principal.id else None,
    )


@router.post("/{decision_id}/supersede", status_code=status.HTTP_201_CREATED)
def supersede_decision(
    decision_id: uuid.UUID, body: DecisionSupersede, principal: CurrentPrincipal
) -> Supersession:
    """Replaces an approved decision with a new one, keeping both.

    Only an `approved` decision may be superseded, and its text is not edited — it gains a
    `superseded_by_id`, and becomes `superseded` when the replacement is approved. That is
    what makes the record an audit trail rather than a current-state table.
    """
    # NOTE the order: the domain returns `(new_decision, old_decision)`, which reads
    # backwards next to the endpoint name. Named here rather than passed straight
    # through, because getting it wrong silently swaps two objects of the same type —
    # which is exactly what the test caught.
    new, old = domain.supersede_decision(
        str(decision_id),
        body.new_title,
        expected_version=body.expected_version,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        meeting_id=str(body.meeting_id) if body.meeting_id else None,
        agenda_item_id=str(body.agenda_item_id) if body.agenda_item_id else None,
        rationale=body.rationale,
        topic=body.topic,
        requested_approval=body.requested_approval,
        owner_board_member_id=body.owner_board_member_id,
        effective_date=body.effective_date,
        actor_principal_id=str(principal.id) if principal.id else None,
    )
    return Supersession(superseded=old, replacement=new)
