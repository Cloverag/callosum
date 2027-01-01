"""Workspace bootstrap and membership administration endpoints (#166 step 5).

`POST /workspaces` — plural, so it does not collide with `POST /auth/workspace`
(A4's *selection* endpoint) — is the one route in this API that does NOT depend on
`CurrentPrincipal`. It cannot: `current_principal()` resolves a `Principal` by
joining `principal` to an ACTIVE membership in a chosen workspace, and a caller
creating their first workspace has neither yet. It depends on `CurrentSession`
instead — identity only, no authorization — and that is the whole reason this
route is allowed to exist at all outside the membership-gated rest of the API.

Every other route here — grant, change, revoke — takes its target workspace from
`CurrentWorkspace`/`CurrentPrincipal` (the session), never from the request body,
per ADR-013 and the maintainer's ruling on #166 step 5.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Response, status
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from meridian import invitations, profiles
from meridian import workspaces as domain
from meridian.api.deps import CurrentMember, CurrentPrincipal, CurrentSession

router = APIRouter(tags=["workspaces"])


class WorkspaceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    external_id: str | None = None


class WorkspaceCreated(BaseModel):
    workspace_id: str


class MembershipGrant(BaseModel):
    """No `workspace_id` field, deliberately — see the module docstring."""

    model_config = ConfigDict(extra="forbid")

    principal_id: uuid.UUID
    role: str


@router.post("/workspaces", status_code=status.HTTP_201_CREATED)
def create_workspace(payload: WorkspaceCreate, session: CurrentSession) -> WorkspaceCreated:
    """Creates a workspace with the caller as its founder.

    `CurrentSession`, not `CurrentPrincipal`: the caller has no membership anywhere
    yet, by construction — that is exactly the gap this route exists to close, and
    depending on `CurrentPrincipal` here would make the route unable to serve the
    one caller it exists for.
    """
    workspace_id = domain.create_workspace(
        payload.name, payload.external_id, session.principal_id
    )
    return WorkspaceCreated(workspace_id=workspace_id)


@router.post(
    "/api/membership",
    status_code=status.HTTP_200_OK,
    # Declared explicitly so the 202 is in the schema and not only in the code. Without
    # this entry the spec shows one success response, and a generated client has no reason
    # to handle the pending case at all — the contract would live in a docstring.
    responses={
        status.HTTP_202_ACCEPTED: {
            "model": domain.MembershipRequest,
            "description": "Filed for approval; no membership was written.",
        }
    },
)
def grant_membership(
    payload: MembershipGrant, principal: CurrentMember, response: Response
) -> domain.Membership | domain.MembershipRequest:
    """Grants a membership, or files one for approval — **200 vs 202** (#225).

    The target workspace is `principal.workspace_id` — the session's own selection
    — never a value from `payload`. Anti-escalation (`domain.grant_membership`)
    refuses a role above the caller's own clearance before any write is attempted.

    **200** means the membership is live, and the body is unchanged from before #225 —
    a founder's or admin's grant takes effect immediately and every existing client
    keeps working. **202 Accepted** means the caller is not an approver: the body is the
    pending `MembershipRequest`, and nothing has been written to `membership`.

    The distinction is carried by the status code because that is the one field a client
    cannot read past by accident. A shared 200 with a `status` field to inspect would let
    a client that never added the check report a pending request as a completed grant —
    which is precisely the false confirmation the approval requirement must not produce.
    """
    outcome = domain.grant_membership(
        str(payload.principal_id),
        payload.role,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )
    if isinstance(outcome, domain.MembershipRequest):
        response.status_code = status.HTTP_202_ACCEPTED
    return outcome


@router.get("/api/membership")
def list_people(principal: CurrentMember) -> list[domain.Person]:
    """Who has access to the caller's workspace, by name. Founders and admins only."""
    return domain.list_people(
        workspace_id=principal.workspace_id, actor_principal_id=str(principal.id)
    )


@router.get("/api/membership/requests")
def list_membership_requests(principal: CurrentMember) -> list[domain.MembershipRequest]:
    """The pending approval queue for the caller's workspace. Founders and admins only.

    There is no matching ambiguity with `/api/membership/{principal_id}/revoke`, despite
    `requests` sitting where a principal id goes on that route: this one is a GET, that
    one is a POST, and the two have different segment counts. The reason `requests` is a
    collection prefix rather than a flat `/api/membership-requests` is that approve and
    reject hang off an individual request — `requests/{id}/approve` — so the queue and
    the two actions on its entries share one path root.
    """
    return domain.list_pending_requests(
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )


@router.post("/api/membership/requests/{request_id}/approve")
def approve_membership_request(
    request_id: uuid.UUID, principal: CurrentMember
) -> domain.Membership:
    """Signs a pending request. Returns the membership that is now in effect.

    Returns a `Membership`, not the decided request: the caller's question is "does this
    person have access now", and answering with the request row would make them fetch
    again to find out.
    """
    return domain.approve_membership_request(
        str(request_id),
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )


@router.post("/api/membership/requests/{request_id}/reject")
def reject_membership_request(
    request_id: uuid.UUID, principal: CurrentMember
) -> domain.MembershipRequest:
    """Refuses a pending request. Nothing is written to `membership`."""
    return domain.reject_membership_request(
        str(request_id),
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )


@router.post("/api/membership/{principal_id}/revoke")
def revoke_membership(principal_id: uuid.UUID, principal: CurrentMember) -> domain.Membership:
    """Revokes a membership (`active = false`) in the caller's workspace."""
    return domain.revoke_membership(
        str(principal_id),
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )


#: One line of a profile: never blank, and short enough to show in a list.
Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120, pattern=r"^[^\r\n]*$")]


class InvitationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Line
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=254)]
    role: str


class InvitationMade(BaseModel):
    invitation: invitations.Invitation
    #: The end of the link. This answer is the only time it is ever shown.
    secret: str


@router.post("/api/invitations", status_code=status.HTTP_201_CREATED)
def invite(payload: InvitationCreate, principal: CurrentPrincipal, response: Response) -> InvitationMade:
    """Makes a link that lets one person join. Founders and admins only. Nothing is sent."""
    response.headers["Cache-Control"] = "no-store"
    invitation, secret = invitations.invite(
        payload.name, payload.email, payload.role,
        workspace_id=principal.workspace_id, actor_principal_id=str(principal.id),
    )
    return InvitationMade(invitation=invitation, secret=secret)


@router.get("/api/invitations")
def list_invitations(principal: CurrentPrincipal) -> list[invitations.Invitation]:
    """Who was invited and has not joined. Founders and admins only."""
    return invitations.list_invitations(workspace_id=principal.workspace_id, actor_principal_id=str(principal.id))


@router.post("/api/invitations/{invitation_id}/withdraw")
def withdraw_invitation(invitation_id: uuid.UUID, principal: CurrentPrincipal) -> dict[str, str]:
    """Stops a link from working."""
    invitations.withdraw(str(invitation_id), workspace_id=principal.workspace_id, actor_principal_id=str(principal.id))
    return {"status": "withdrawn"}


class CompanyPatch(BaseModel):
    """Omit a field to leave it alone, send `null` to clear it. The name cannot be cleared."""

    model_config = ConfigDict(extra="forbid")

    expected_version: int
    name: Line = ""
    stage: Literal["pre_seed", "seed", "series_a", "series_b", "later"] | None = None
    industry: Line | None = None
    time_zone: Line | None = None
    board_meets: Literal["monthly", "every_two_months", "quarterly", "twice_a_year", "as_needed"] | None = None
    default_sensitivity: Annotated[int, Field(ge=0, le=3)] | None = None
    reminder_days: Annotated[int, Field(ge=0, le=60)] = 7  # left out, it is not sent on; null is refused


class ProfilePatch(BaseModel):
    """The caller's own details: there is no field for whose."""

    model_config = ConfigDict(extra="forbid")

    name: Line = ""
    job_title: Line | None = None
    time_zone: Line | None = None


@router.patch("/api/company")
def update_company(payload: CompanyPatch, principal: CurrentPrincipal) -> profiles.Company:
    """What the company says about itself. Founders and admins only; every member reads it in `/auth/context`."""
    return profiles.update_company(
        payload.model_dump(exclude_unset=True, exclude={"expected_version"}),
        expected_version=payload.expected_version,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )


@router.patch("/api/profile")
def update_profile(payload: ProfilePatch, principal: CurrentMember) -> profiles.PersonProfile:
    """The caller's own name, job title and time zone, whatever their role."""
    return profiles.update_person(
        payload.model_dump(exclude_unset=True),
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
    )
