"""Join by invitation (P6.5-B, ADR-021).

A founder or an admin names a person, an email address and a role, and gets a link to send. Nothing is
sent from here. The person opens it, signs in, and only then exists in Meridian: `accept_invitation()`
(migration 0039) writes the person, their login and their membership together.

The secret is in the link and nowhere else: the database has its hash, and it is never logged, put in
the audit trail or shown a second time. A lost link is replaced by inviting again.

An operator invites the first founder of a new company from the command line:

    python -m meridian.invitations "Aster Ltd" "Ada Lovelace" ada@example.com --site https://meridian.example
"""

import argparse
import hashlib
import secrets
import sys
from dataclasses import dataclass
from datetime import datetime

import psycopg
from psycopg.rows import dict_row

from callosum import store
from callosum.config import settings
from meridian import audit
from meridian.workspaces import _clearance_for, assert_approver, close_invitations


class InvitationError(Exception):
    """Base for this module's errors."""


class InvitationValidationError(InvitationError):
    """Something in the form cannot be used."""


class InvitationNotFoundError(InvitationError):
    """No open invitation with this id, or no link that still works with this secret."""


class AlreadyHereError(InvitationError):
    """The person, or somebody with their name, already has access."""


@dataclass(frozen=True)
class Invitation:
    id: str
    name: str
    email: str
    role: str
    invited_by: str
    created_at: datetime
    expires_at: datetime
    #: Why a link that is still open does not work: `expired`, or its sender lost the right to invite.
    problem: str | None


@dataclass(frozen=True)
class Offer:
    """What a link says to whoever opens it, before they sign in."""

    company: str
    invited_by: str | None
    name: str
    #: The first letter and the domain: enough for the person invited, and little for anybody else.
    email_hint: str
    role: str
    expires_at: datetime


@dataclass(frozen=True)
class Acceptance:
    #: `joined`; `member`, who had access before; or why not: `closed`, `email`, `known`, `again`.
    outcome: str
    principal_id: str | None = None
    workspace_id: str | None = None


_OPEN = """
    SELECT i.id, i.name, i.email, i.role, i.invited_by, i.created_at, i.expires_at,
           CASE WHEN i.expires_at <= now() THEN 'expired'
                WHEN m.principal_id IS NULL THEN 'sender' END AS problem
      FROM invitation i
 LEFT JOIN membership m ON m.workspace_id = i.workspace_id AND m.principal_id = i.invited_by
       AND m.active AND m.role IN ('founder', 'admin')
     WHERE i.workspace_id = %s AND i.status = 'open' AND i.invited_by IS NOT NULL"""


def _row(row: dict) -> Invitation:
    return Invitation(**row | {"id": str(row["id"]), "invited_by": str(row["invited_by"])})


def _new_secret() -> tuple[str, bytes]:
    secret = secrets.token_urlsafe(32)
    return secret, hashlib.sha256(secret.encode()).digest()


def _details(name: str, email: str) -> tuple[str, str]:
    name, email = name.strip(), email.strip().lower()
    local, _, domain = email.rpartition("@")
    if not name or len(name) > 120 or "\n" in name or "\r" in name:
        raise InvitationValidationError("Write their name on one line.")
    if not local or not domain or len(email) > 254 or any(c.isspace() for c in email):
        raise InvitationValidationError("That is not an email address.")
    return name, email


def invite(name: str, email: str, role: str, *, workspace_id: str, actor_principal_id: str) -> tuple[Invitation, str]:
    """Makes an invitation and returns it with its secret, which cannot be read again.

    Founders and admins only. They hold the highest level there is, so nobody invites above their own;
    that they still hold it is asked again when the link is used. An earlier open invitation to the
    same address stops working.
    """
    name, email = _details(name, email)
    clearance = _clearance_for(role)
    secret, digest = _new_secret()
    with store.pg(workspace_id) as conn:
        assert_approver(conn, actor_principal_id, workspace_id, "invite somebody")
        # Row security shows only the people of this workspace, so this says nothing about any other.
        here = conn.execute(
            """
            SELECT lower(btrim(p.email)) IS NOT DISTINCT FROM %(email)s AS same_email
              FROM principal p JOIN membership m ON m.principal_id = p.id AND m.workspace_id = %(ws)s
             WHERE (lower(btrim(p.email)) = %(email)s AND m.active)
                OR (lower(btrim(p.name)) = lower(%(name)s) AND lower(btrim(p.email)) IS DISTINCT FROM %(email)s)
             ORDER BY same_email DESC LIMIT 1
            """,
            {"email": email, "name": name, "ws": workspace_id},
        ).fetchone()
        if here:
            raise AlreadyHereError(
                "Somebody with this email already has access. Change their role instead." if here["same_email"]
                else "Somebody here already has this name. Add an initial, so that records show who is who."
            )
        if conn.execute(
            "SELECT 1 FROM invitation WHERE workspace_id = %s AND status = 'open' AND expires_at > now()"
            " AND lower(btrim(name)) = lower(%s) AND email <> %s",
            (workspace_id, name, email),
        ).fetchone():
            raise AlreadyHereError("Somebody with this name is already invited. Add an initial, so that records show who is who.")
        close_invitations(conn, workspace_id=workspace_id, actor_principal_id=actor_principal_id, email=email)
        try:
            made = conn.execute(
                """
                INSERT INTO invitation (workspace_id, name, email, role, clearance, secret_hash, invited_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id
                """,
                (workspace_id, name, email, role, clearance, digest, actor_principal_id),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise AlreadyHereError("Somebody else invited them at the same moment. Look at the list again.") from exc
        audit.record_audit_event(
            conn, aggregate_type="invitation", aggregate_id=made["id"], action="created",
            actor_principal_id=actor_principal_id, payload={"role": role}, workspace_id=workspace_id,
        )
        row = conn.execute(_OPEN + " AND i.id = %s", (workspace_id, made["id"])).fetchone()
    return _row(row), secret


def list_invitations(*, workspace_id: str, actor_principal_id: str) -> list[Invitation]:
    """Who was invited and has not joined. Founders and admins only."""
    with store.pg(workspace_id) as conn:
        assert_approver(conn, actor_principal_id, workspace_id, "read who was invited")
        rows = conn.execute(_OPEN + " ORDER BY i.created_at, i.id", (workspace_id,)).fetchall()
    return [_row(r) for r in rows]


def withdraw(invitation_id: str, *, workspace_id: str, actor_principal_id: str) -> None:
    """Stops a link from working. Any founder or admin may, whoever sent it."""
    with store.pg(workspace_id) as conn:
        assert_approver(conn, actor_principal_id, workspace_id, "withdraw an invitation")
        if not close_invitations(
            conn, workspace_id=workspace_id, actor_principal_id=actor_principal_id, invitation_id=invitation_id
        ):
            raise InvitationNotFoundError("This invitation was already used or withdrawn.")


def look(secret: str) -> Offer:
    """What a link offers. One answer for wrong, used, withdrawn and expired, so it tells nothing apart."""
    row = store.read(store.DEFAULT_WORKSPACE_ID, ("SELECT * FROM look_at_invitation(%s)", (secret,)))[0].fetchone()
    if row is None:
        raise InvitationNotFoundError("This link no longer works. Ask whoever sent it for a new one.")
    email = row.pop("email")
    return Offer(**row, email_hint=f"{email[0]}…@{email.rpartition('@')[2]}")


def accept(secret: str, *, provider: str, subject: str, email: str) -> Acceptance:
    """Uses a link for somebody who has just signed in. `email` must be one the provider has verified."""
    try:
        with store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
            done = conn.execute(
                "SELECT * FROM accept_invitation(%s, %s, %s, %s)", (secret, provider, subject, email)
            ).fetchone()
            if done["o_outcome"] not in ("joined", "member"):
                return Acceptance(done["o_outcome"])
            person, workspace_id = str(done["o_principal_id"]), str(done["o_workspace_id"])
            # Only now is there a workspace, and somebody in it to name as the actor.
            conn.execute("SELECT set_config('app.workspace_id', %s, false)", (workspace_id,))
            sent = conn.execute(
                "SELECT role, invited_by FROM invitation WHERE id = %s", (done["o_invitation_id"],)
            ).fetchone()
            invited_by = sent["invited_by"] and str(sent["invited_by"])
            audit.record_audit_event(
                conn, aggregate_type="invitation", aggregate_id=done["o_invitation_id"], action="status_changed",
                actor_principal_id=person, payload={"status": "used"}, workspace_id=workspace_id,
            )
            if done["o_outcome"] == "joined":
                audit.record_audit_event(
                    conn, aggregate_type="membership", aggregate_id=person, action="created",
                    actor_principal_id=person, workspace_id=workspace_id,
                    payload={"role": sent["role"], "active": True, "invited_by": invited_by,
                             "invitation_id": str(done["o_invitation_id"])},
                )
            return Acceptance(done["o_outcome"], person, workspace_id)
    except psycopg.errors.UniqueViolation:
        # Two first sign-ins of one person at once. The other one made them, so the next try finds them.
        return Acceptance("again")


def invite_first_founder(company: str, name: str, email: str) -> str:
    """An operator's invitation to a company that has nobody yet. Returns the secret.

    Run again for the same company name while nobody has joined, it replaces the link and makes no
    second company. Uses the administrator's connection: nobody at runtime may invite in no one's name.
    """
    name, email = _details(name, email)
    company = company.strip()
    if not company:
        raise InvitationValidationError("Write the company's name.")
    secret, digest = _new_secret()
    with psycopg.connect(settings().postgres_dsn, row_factory=dict_row) as conn:
        empty = conn.execute(
            """
            SELECT w.id FROM workspace w
             WHERE w.name = %s
               AND EXISTS (SELECT 1 FROM invitation i WHERE i.workspace_id = w.id AND i.invited_by IS NULL)
               AND NOT EXISTS (SELECT 1 FROM membership m WHERE m.workspace_id = w.id)
             ORDER BY w.created_at DESC LIMIT 1 FOR UPDATE OF w
            """,
            (company,),
        ).fetchone()
        workspace = empty or conn.execute("INSERT INTO workspace (name) VALUES (%s) RETURNING id", (company,)).fetchone()
        conn.execute(
            "UPDATE invitation SET status = 'withdrawn', closed_at = now() WHERE workspace_id = %s AND status = 'open'",
            (workspace["id"],),
        )
        made = conn.execute(
            "INSERT INTO invitation (workspace_id, name, email, role, clearance, secret_hash)"
            " VALUES (%s, %s, %s, 'founder', %s, %s) RETURNING id",
            (workspace["id"], name, email, _clearance_for("founder"), digest),
        ).fetchone()
        audit.record_audit_event(
            conn, aggregate_type="invitation", aggregate_id=made["id"], action="created",
            payload={"role": "founder", "by": "operator"}, workspace_id=workspace["id"],
        )
    return secret


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m meridian.invitations", description="Invite the first founder of a new company.")
    parser.add_argument("company")
    parser.add_argument("name")
    parser.add_argument("email")
    parser.add_argument("--site", default="http://localhost:3000", help="the address people open Meridian at")
    asked = parser.parse_args()
    if not sys.stdout.isatty():
        # Before anything is made: a link that went into a file or a log would let its reader in.
        parser.error("run this at a terminal: it shows the link once, and a log would keep it")
    try:
        secret = invite_first_founder(asked.company, asked.name, asked.email)
    except InvitationError as exc:
        parser.error(str(exc))
    print(f"Send this to {asked.name}. It works once, for 7 days, and only for {asked.email}:\n")
    print(f"{asked.site.rstrip('/')}/join#{secret}")


if __name__ == "__main__":
    main()
