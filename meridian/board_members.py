"""BoardMember domain — governance directory (Meridian P2, checkpoint 5a).

This module owns the people who participate in a board: who they are, what
capacity they sit in, and whether they carry a vote.

**`board_member` is not `membership`, and the distinction is load-bearing.**

    membership      Can this login see this workspace, and at what clearance?
                    Keyed (principal_id, workspace_id). Requires a `principal`.

    board_member    Who sits on this board, in what capacity, with what vote?
                    Keyed on its own id. `principal_id` is NULLABLE.

A non-executive director who never signs in must still be recordable, votable
and assignable, which is why the link to `principal` is optional. Someone will
otherwise join these two tables wrongly; they overlap in subject and not in
meaning.

Design contract:
  - All database operations execute through `store.pg(workspace_id)` under the
    `callosum_app` role, so Row-Level Security enforces tenant isolation.
  - Roles: ('director', 'observer', 'executive', 'administrator', 'adviser').
  - Voting status: ('voting', 'non_voting', 'recused') — the member's STANDING
    status. Per-motion recusal belongs on the vote, not on the person.
  - Members are deactivated, never deleted: a member who recorded a stance must
    stay resolvable forever.
  - Every mutation is version-guarded by optimistic concurrency.
  - No clearance column. Clearance is `membership`'s, by the P1 design.
"""

import re
import uuid
from dataclasses import dataclass
from datetime import datetime

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID

from meridian import audit
from meridian.workspaces import _APPROVER_ROLES, EDITOR_ROLES

DIRECTOR = "director"
OBSERVER = "observer"
EXECUTIVE = "executive"
ADMINISTRATOR = "administrator"
ADVISER = "adviser"

ALLOWED_ROLES = frozenset({DIRECTOR, OBSERVER, EXECUTIVE, ADMINISTRATOR, ADVISER})

VOTING = "voting"
NON_VOTING = "non_voting"
RECUSED = "recused"

ALLOWED_VOTING = frozenset({VOTING, NON_VOTING, RECUSED})

#: One address and nothing else: no name, no list, no comment in brackets, no second line.
_NOT_IN_ADDRESS = re.compile(r'[\s,;:<>()\[\]\\"]')


def is_one_address(text: str) -> bool:
    name, _, site = text.partition("@")
    return bool(name and site) and "@" not in site and not _NOT_IN_ADDRESS.search(text)


# Sentinel so `update_member(..., organization=None)` can clear a field, which is
# distinguishable from omitting the argument. Same idiom as `decisions.py`.
_UNSET = object()


# ---------------------------------------------------------------------------
# Typed Domain Exceptions
# ---------------------------------------------------------------------------

class BoardMemberError(Exception):
    """Base class for board-member domain errors."""


class BoardMemberNotFound(BoardMemberError):
    """No board member with that ID is visible in this workspace."""


class StaleBoardMemberError(BoardMemberError):
    """Optimistic-concurrency conflict: the member was modified since it was read."""


class BoardMemberValidationError(BoardMemberError):
    """Requested change violates domain rules (empty name, unknown role or vote status)."""


class ActingForMemberDenied(BoardMemberError):
    """The caller tried to record a vote or update in another board member's name."""


def _assert_may_link(conn, principal_id, actor_principal_id: str | None) -> None:
    if actor_principal_id is not None:
        actor = conn.execute(
            "SELECT role FROM membership WHERE principal_id = %s AND active",
            (uuid.UUID(str(actor_principal_id)),),
        ).fetchone()
        if actor is None or actor["role"] not in _APPROVER_ROLES:
            raise ActingForMemberDenied("only a founder or an admin may link a board seat to a login")
    if principal_id and conn.execute(
        "SELECT 1 FROM membership WHERE principal_id = %s AND active", (uuid.UUID(str(principal_id)),)
    ).fetchone() is None:
        raise BoardMemberValidationError("That login has no access to this workspace.")


def _assert_only_seat(conn, seat: dict) -> None:
    """One login holds one active seat, or one person votes twice. Call after the write."""
    if not (seat["active"] and seat["principal_id"]):
        return
    # Two links to one login queue here, so the second one sees the first.
    conn.execute("SELECT 1 FROM membership WHERE principal_id = %s FOR UPDATE", (seat["principal_id"],))
    if conn.execute(
        "SELECT 1 FROM board_member WHERE principal_id = %s AND active AND id <> %s", (seat["principal_id"], seat["id"])
    ).fetchone():
        raise BoardMemberValidationError("That login already holds another seat on this board.")


def assert_may_act_for(
    conn,
    *,
    actor_principal_id: str | None,
    member_id: uuid.UUID | None = None,
    full_name: str | None = None,
) -> bool:
    """Refuses a write made in a board member's name by someone who is not them (#249).

    Allowed for an editor (the company secretary case, for directors with no login) or when
    the member's login IS the actor. The member is named by `member_id`, or by `full_name`
    for a stance, which records a name rather than a seat. `actor_principal_id=None` is the
    non-HTTP caller (CLI, tests); every API route passes the resolved principal. True for an
    editor or such a caller, False for somebody who may because the seat is theirs.

    The role is read from the active membership on this RLS-scoped connection, never taken
    from the caller.
    """
    if actor_principal_id is None:
        return True
    actor = uuid.UUID(str(actor_principal_id))
    m = conn.execute(
        "SELECT role FROM membership WHERE principal_id = %s AND active", (actor,)
    ).fetchone()
    if m is not None and m["role"] in EDITOR_ROLES:
        return True
    seat = conn.execute(
        "SELECT 1 FROM board_member WHERE principal_id = %s AND active"
        " AND (id = %s OR full_name = %s)",
        (actor, member_id, full_name),
    ).fetchone()
    if seat is None:
        raise ActingForMemberDenied("you may only record this for your own board seat")
    return False


# ---------------------------------------------------------------------------
# Read Model
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class BoardMember:
    id: str
    workspace_id: str
    #: NULL when this person has no login. Not a defect — see the module docstring.
    principal_id: str | None
    full_name: str
    organization: str | None
    role: str
    contact_email: str | None
    voting: str
    active: bool
    version: int
    created_at: datetime
    updated_at: datetime


def _row_to_member(row: dict) -> BoardMember:
    return BoardMember(
        id=str(row["id"]),
        workspace_id=str(row["workspace_id"]),
        principal_id=str(row["principal_id"]) if row["principal_id"] else None,
        full_name=row["full_name"],
        organization=row["organization"],
        role=row["role"],
        contact_email=row["contact_email"],
        voting=row["voting"],
        active=row["active"],
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _audit_payload(row: dict) -> dict:
    """The governance-relevant facts about a member, for the audit trail.

    **Deliberately not the whole row.** `contact_email` is personal data with no
    governance meaning — an auditor asking "who could vote, and when did that change?"
    never needs it, and the audit table is append-only, so anything written here can
    never be corrected or removed. `full_name` is included because a trail naming
    `board_member <uuid>` is unreadable without joining to a row that may since have
    been edited, and the directory is workspace-visible in any case.

    `role` and `voting` are the two fields with real consequences: they decide who
    counts toward a quorum. `active` answers whether the member was on the board at
    the time of the event.
    """
    return {
        "full_name": row["full_name"],
        "role": row["role"],
        "voting": row["voting"],
        "active": row["active"],
    }


def _validate(full_name: str | None, role: str | None, voting: str | None, contact_email: str | None = None) -> None:
    if full_name is not None and not full_name.strip():
        raise BoardMemberValidationError("full_name must not be empty")
    if role is not None and role not in ALLOWED_ROLES:
        raise BoardMemberValidationError(f"unknown board role: {role!r}")
    if voting is not None and voting not in ALLOWED_VOTING:
        raise BoardMemberValidationError(f"unknown voting status: {voting!r}")
    # Found out here, and not by whoever later wants to send a reminder.
    if contact_email and contact_email.strip() and not is_one_address(contact_email.strip()):
        raise BoardMemberValidationError("The contact e-mail must be one address, such as name@company.com.")


# ---------------------------------------------------------------------------
# Public Operations
# ---------------------------------------------------------------------------

def create_member(
    full_name: str,
    role: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    principal_id: str | None = None,
    organization: str | None = None,
    contact_email: str | None = None,
    voting: str = VOTING,
    actor_principal_id: str | None = None,
) -> BoardMember:
    """Adds a person to the board directory.

    `principal_id` is optional by design: a director with no login is still a
    board member.
    """
    _validate(full_name, role, voting, contact_email)

    with store.pg(workspace_id) as conn:
        p_uuid = uuid.UUID(str(principal_id)) if principal_id else None
        if p_uuid:
            _assert_may_link(conn, p_uuid, actor_principal_id)

        row = conn.execute(
            """
            INSERT INTO board_member
                (workspace_id, principal_id, full_name, organization, role, contact_email, voting)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                workspace_id,
                p_uuid,
                full_name.strip(),
                organization.strip() if organization and organization.strip() else None,
                role,
                contact_email.strip() if contact_email and contact_email.strip() else None,
                voting,
            ),
        ).fetchone()
        _assert_only_seat(conn, row)

        audit.record_audit_event(
            conn,
            aggregate_type="board_member",
            aggregate_id=row["id"],
            action="created",
            actor_principal_id=actor_principal_id,
            payload=_audit_payload(row),
            workspace_id=workspace_id,
        )

    return _row_to_member(row)


def get_member(member_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID) -> BoardMember:
    """Fetches one member by id, active or not.

    Deliberately returns inactive members: historical stances resolve through
    this, and a departed director must not become unresolvable.
    """
    member_uuid = uuid.UUID(str(member_id))
    row = store.read(workspace_id, ("SELECT * FROM board_member WHERE id = %s", (member_uuid,)))[0].fetchone()
    if row is None:
        raise BoardMemberNotFound(str(member_id))
    return _row_to_member(row)


def list_members(
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    active: bool | None = True,
    role: str | None = None,
) -> list[BoardMember]:
    """Lists the directory, active members only unless asked otherwise.

    `active=True` is the default because the directory's everyday use is "who is
    on the board now". Pass `active=None` for the full historical roster.
    """
    if role is not None and role not in ALLOWED_ROLES:
        raise BoardMemberValidationError(f"unknown board role: {role!r}")

    query = "SELECT * FROM board_member WHERE TRUE"
    params: list = []

    if active is not None:
        query += " AND active = %s"
        params.append(active)
    if role is not None:
        query += " AND role = %s"
        params.append(role)

    query += " ORDER BY full_name ASC, created_at ASC"

    rows = store.read(workspace_id, (query, params))[0].fetchall()
    return [_row_to_member(r) for r in rows]


def update_member(
    member_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    full_name=_UNSET,
    organization=_UNSET,
    role=_UNSET,
    contact_email=_UNSET,
    voting=_UNSET,
    principal_id=_UNSET,
    actor_principal_id: str | None = None,
) -> BoardMember:
    """Updates directory fields under optimistic concurrency.

    `principal_id` links the seat to a login, or unlinks it with `None`. Only a founder or
    an admin may: whoever holds the login can vote for the seat.

    `active` is not settable here — use `deactivate_member` / `reactivate_member`,
    so a departure is an explicit act rather than a field edit.
    """
    if full_name is None or role is None or voting is None:
        raise BoardMemberValidationError("full_name, role and voting cannot be cleared")
    _validate(
        full_name if full_name is not _UNSET else None,
        role if role is not _UNSET else None,
        voting if voting is not _UNSET else None,
        contact_email if contact_email is not _UNSET else None,
    )

    sets: list[str] = []
    params: list = []
    # Names, not values. `_audit_payload` records what the fields now hold; this
    # records which of them this particular edit touched, which is the question a
    # trail of successive updates cannot otherwise answer.
    changed: list[str] = []

    if full_name is not _UNSET:
        sets.append("full_name = %s")
        params.append(full_name.strip())
        changed.append("full_name")
    if organization is not _UNSET:
        sets.append("organization = %s")
        params.append(organization.strip() if organization and organization.strip() else None)
        changed.append("organization")
    if role is not _UNSET:
        sets.append("role = %s")
        params.append(role)
        changed.append("role")
    if contact_email is not _UNSET:
        sets.append("contact_email = %s")
        params.append(contact_email.strip() if contact_email and contact_email.strip() else None)
        changed.append("contact_email")
    if voting is not _UNSET:
        sets.append("voting = %s")
        params.append(voting)
        changed.append("voting")

    if principal_id is not _UNSET:
        with store.pg(workspace_id) as conn:
            _assert_may_link(conn, principal_id, actor_principal_id)
        sets.append("principal_id = %s")
        params.append(uuid.UUID(str(principal_id)) if principal_id else None)
        changed.append("principal_id")

    if not sets:
        raise BoardMemberValidationError("no fields to update")

    return _apply_update(
        member_id,
        sets,
        params,
        expected_version,
        workspace_id,
        action="updated",
        actor_principal_id=actor_principal_id,
        changed_fields=changed,
    )


def deactivate_member(
    member_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    actor_principal_id: str | None = None,
) -> BoardMember:
    """Marks a member inactive. There is no hard delete, deliberately.

    A member who recorded a stance or cast a vote must remain resolvable forever:
    deleting them would orphan history the immutability contract says is
    permanent. Inactive members drop out of the default `list_members()` but
    still resolve by id.
    """
    return _apply_update(
        member_id,
        ["active = false"],
        [],
        expected_version,
        workspace_id,
        action="status_changed",
        actor_principal_id=actor_principal_id,
    )


def reactivate_member(
    member_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    actor_principal_id: str | None = None,
) -> BoardMember:
    """Returns a previously departed member to the active roster."""
    return _apply_update(
        member_id,
        ["active = true"],
        [],
        expected_version,
        workspace_id,
        action="status_changed",
        actor_principal_id=actor_principal_id,
    )


def _apply_update(
    member_id: str,
    sets: list[str],
    params: list,
    expected_version: int,
    workspace_id: str,
    *,
    action: str,
    actor_principal_id: str | None = None,
    changed_fields: list[str] | None = None,
) -> BoardMember:
    """Shared version-guarded write, and the one place a member mutation is audited.

    The guard is `WHERE id = %s AND version = %s`: zero rows updated means either
    the member is invisible in this workspace or someone else wrote first, and
    those are distinguished by a follow-up read rather than by guessing.

    **`action` is required and has no default.** All three mutating callers funnel
    through here, so a default would silently mislabel whichever one forgot to pass
    it — and the distinction it carries is the governance-relevant one. Leaving the
    board is `status_changed`, matching `commitments.record_update`, which already
    uses that action for exactly this shape: a state transition rather than a field
    edit. Editing directory fields is `updated`. The two can never be confused at the
    source either, because `active` is not settable through `update_member`.

    The write is inside the same transaction as the mutation, and after the row is
    confirmed — a rolled-back update must not leave an event claiming it happened,
    and a refused one (`BoardMemberNotFound`, `StaleBoardMemberError`) must not be
    recorded as a change that never occurred.
    """
    member_uuid = uuid.UUID(str(member_id))
    sets = [*sets, "version = version + 1", "updated_at = now()"]

    with store.pg(workspace_id) as conn:
        row = conn.execute(
            f"UPDATE board_member SET {', '.join(sets)} "
            "WHERE id = %s AND version = %s RETURNING *",
            (*params, member_uuid, expected_version),
        ).fetchone()

        if row is None:
            exists = conn.execute(
                "SELECT 1 FROM board_member WHERE id = %s", (member_uuid,)
            ).fetchone()
            if exists is None:
                raise BoardMemberNotFound(str(member_id))
            raise StaleBoardMemberError(
                f"board member {member_id} was modified since version {expected_version}"
            )

        # Only what can create a second seat; any other edit of an old double must still work.
        if "active = true" in sets or "principal_id = %s" in sets:
            _assert_only_seat(conn, row)

        payload = _audit_payload(row)
        if changed_fields:
            payload["changed_fields"] = changed_fields
        audit.record_audit_event(
            conn,
            aggregate_type="board_member",
            aggregate_id=member_uuid,
            action=action,
            actor_principal_id=actor_principal_id,
            payload=payload,
            workspace_id=workspace_id,
        )

    return _row_to_member(row)
