"""What a company and a person say about themselves (P6.5-C, P6.5-D, P6.5-F).

A founder or an admin changes the company; everybody changes themselves and nobody else. Every
change is in the audit trail with the old value, because a name is shown beside what its owner
approved: whoever reads "approved by" must be able to find out what they were called then.
"""

from dataclasses import dataclass
from typing import Any

from psycopg import sql

from meridian import audit
from meridian.workspaces import assert_approver

from callosum import store


class ProfileError(Exception):
    """Base for this module's errors."""


class StaleCompanyError(ProfileError):
    """Somebody else changed the company first."""


class NameInUseError(ProfileError):
    """Somebody here already has this name, and records show who did what by name."""


class UnknownTimeZoneError(ProfileError):
    """Not a time zone the database knows."""


@dataclass(frozen=True)
class Company:
    name: str
    stage: str | None
    industry: str | None
    time_zone: str | None
    board_meets: str | None
    #: The level a form starts on for a new document or note. None: every one is asked.
    default_sensitivity: int | None
    #: How many days before its due date work counts as due soon.
    reminder_days: int
    version: int


@dataclass(frozen=True)
class PersonProfile:
    name: str
    job_title: str | None
    time_zone: str | None


_COMPANY = "name, stage, industry, time_zone, board_meets, default_sensitivity, reminder_days, version"
_PERSON = "name, job_title, time_zone"


def read(*, workspace_id: str, principal_id: str) -> tuple[Company, PersonProfile]:
    """The company, and the person asking."""
    company, person = (found.fetchone() for found in store.read(
        workspace_id,
        (f"SELECT {_COMPANY} FROM workspace WHERE id = %s", (workspace_id,)),
        (f"SELECT {_PERSON} FROM principal WHERE id = %s", (principal_id,)),
    ))
    return Company(**company), PersonProfile(**person)


def update_company(
    changes: dict[str, Any], *, expected_version: int, workspace_id: str, actor_principal_id: str
) -> Company:
    """Changes what is named in `changes`; `None` clears it. Founders and admins only."""
    with store.pg(workspace_id) as conn:
        assert_approver(conn, actor_principal_id, workspace_id, "change the company's details")
        # NO KEY: every new record points at its workspace, and must not wait for this.
        was = conn.execute(
            f"SELECT {_COMPANY} FROM workspace WHERE id = %s FOR NO KEY UPDATE", (workspace_id,)
        ).fetchone()
        if was["version"] != expected_version:
            raise StaleCompanyError(f"expected version {expected_version}, current {was['version']}")
        moved = _write(conn, "workspace", workspace_id, was, changes)
        if moved:
            was = conn.execute(
                f"UPDATE workspace SET version = version + 1 WHERE id = %s RETURNING {_COMPANY}", (workspace_id,)
            ).fetchone()
            _record(conn, "company", workspace_id, moved, workspace_id, actor_principal_id)
    return Company(**was)


def update_person(changes: dict[str, Any], *, workspace_id: str, actor_principal_id: str) -> PersonProfile:
    """Changes the caller's own details. There is no way to name anybody else.

    shortcut: a person has one name in every workspace, and only this one's audit trail says it
    changed; write it to each of theirs when people with several workspaces ask for it.
    """
    with store.pg(workspace_id) as conn:
        was = conn.execute(
            f"SELECT {_PERSON} FROM principal WHERE id = %s FOR NO KEY UPDATE", (actor_principal_id,)
        ).fetchone()
        name = changes.get("name", was["name"])
        if name != was["name"] and conn.execute(
            "SELECT 1 FROM principal WHERE id <> %s AND lower(btrim(name)) = lower(%s)", (actor_principal_id, name)
        ).fetchone():
            raise NameInUseError("Somebody here already has this name. Add an initial, so that records show who is who.")
        moved = _write(conn, "principal", actor_principal_id, was, changes)
        if moved:
            _record(conn, "person", actor_principal_id, moved, workspace_id, actor_principal_id)
    return PersonProfile(**was | {field: values["to"] for field, values in moved.items()})


def _write(conn, table: str, row_id: str, was: dict, changes: dict[str, Any]) -> dict[str, dict]:
    """Saves the fields that are really different, and says what each one was."""
    moved = {field: {"from": was[field], "to": to} for field, to in changes.items() if to != was[field]}
    if not moved:
        return {}
    # As the database writes it, so that nobody has to keep a second list of the world's time zones.
    if zone := moved.get("time_zone", {}).get("to"):
        if not conn.execute("SELECT 1 FROM pg_timezone_names WHERE name = %s", (zone,)).fetchone():
            raise UnknownTimeZoneError(f"time_zone: {zone} is not a time zone")
    conn.execute(
        sql.SQL("UPDATE {} SET {} WHERE id = %s").format(
            sql.Identifier(table),
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(field)) for field in moved),
        ),
        (*(values["to"] for values in moved.values()), row_id),
    )
    return moved


def _record(conn, kind: str, row_id: str, moved: dict, workspace_id: str, actor_principal_id: str) -> None:
    audit.record_audit_event(
        conn,
        aggregate_type=kind,
        aggregate_id=row_id,
        action="updated",
        actor_principal_id=actor_principal_id,
        payload=moved,
        workspace_id=workspace_id,
    )
