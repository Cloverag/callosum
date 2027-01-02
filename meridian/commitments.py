"""Commitment domain — product-domain aggregate (Meridian P2, checkpoint 7).

This module owns the accountable work a decision produced, and the append-only trail
of updates against it. FR-EXEC-01: owner, accountable team, due date, status, source
decision, evidence pointer.

Design contract:
  - All database operations execute through `store.pg(workspace_id)` under `callosum_app`
    role, so Row-Level Security automatically enforces tenant isolation.
  - A commitment CANNOT exist without a source decision. `decision_id` is NOT NULL and
    composite-FK'd; untraceable work is what this product exists to prevent.
  - Lifecycle: `open` -> `in_progress` | `blocked` | `cancelled`;
    `in_progress` -> `completed` | `blocked` | `cancelled`;
    `blocked` -> `in_progress` | `cancelled`. Only `completed` and `cancelled` are
    terminal — a blocked task is expected to unblock.
  - Updates are append-only. There is no edit or delete path, because an editable
    trail is not evidence.
  - Every mutation is version-guarded by optimistic concurrency (`version = version + 1`).

DELIBERATELY NOT LOCKED TO THE MEETING. Unlike resolutions, a commitment must remain
workable long after its meeting is completed — reporting progress at the *next* meeting
is the entire point of the object. There is no `_LOCKED_MEETING_STATUSES` here, and its
absence is a decision rather than an omission.

DELIVERY IS INERT IN P2. `external_system`, `external_task_id`, `delivery_status` and
`delivery_attempts` model retry STATE; no adapter dispatches anything. FR-EXEC-03 —
failed delivery must never falsely mark an action delivered — is enforced by a CHECK
constraint in `0015_commitment`, not by this module, so it holds against direct SQL too.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import audit, corrections, paging

OPEN = "open"
IN_PROGRESS = "in_progress"
BLOCKED = "blocked"
COMPLETED = "completed"
CANCELLED = "cancelled"

COMMITMENT_STATUSES = frozenset({OPEN, IN_PROGRESS, BLOCKED, COMPLETED, CANCELLED})

_ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    OPEN: frozenset({IN_PROGRESS, BLOCKED, CANCELLED}),
    IN_PROGRESS: frozenset({COMPLETED, BLOCKED, CANCELLED}),
    # Not terminal, on purpose. Work that is blocked is expected to resume; making
    # this an exit would repeat the `deferred` (CP4) and `archived` (CP6) mistake.
    BLOCKED: frozenset({IN_PROGRESS, CANCELLED}),
    COMPLETED: frozenset(),
    CANCELLED: frozenset(),
}

NOT_DISPATCHED = "not_dispatched"
PENDING = "pending"
DELIVERED = "delivered"
FAILED = "failed"

DELIVERY_STATUSES = frozenset({NOT_DISPATCHED, PENDING, DELIVERED, FAILED})

_UNSET = object()

#: A commitment with its decision's title and state, which are NULL above the reader's level: a
#: decision can be restricted after its work was made. For SELECT and RETURNING; takes the clearance twice.
_COLUMNS = (
    "commitment.*,"
    " (SELECT title FROM decision d WHERE d.id = commitment.decision_id AND d.sensitivity <= %s) AS decision_title,"
    " (SELECT status FROM decision d WHERE d.id = commitment.decision_id AND d.sensitivity <= %s) AS decision_status"
)


# ---------------------------------------------------------------------------
# Typed Domain Exceptions
# ---------------------------------------------------------------------------

class CommitmentError(Exception):
    """Base class for commitment-domain errors."""


class CommitmentNotFound(CommitmentError):
    """No commitment with that ID is visible in this workspace."""


class CommitmentLockedError(CommitmentError):
    """The commitment is in a terminal state, or the transition is not allowed."""


class StaleCommitmentError(CommitmentError):
    """Optimistic-concurrency conflict: commitment was modified since it was read."""


class CommitmentValidationError(CommitmentError):
    """Requested change violates domain rules (e.g. empty title, invalid status)."""


class DecisionNotFound(CommitmentError):
    """No decision with that ID is visible in this workspace.

    Raised for both "no such decision" and "belongs to another workspace": the
    RLS-scoped read cannot distinguish them, and reporting the difference would
    confirm the existence of another tenant's row.
    """


class ResolutionNotFound(CommitmentError):
    """No resolution with that ID is visible in this workspace."""


class BoardMemberNotFound(CommitmentError):
    """No board member with that ID is visible here, or they are inactive."""


# ---------------------------------------------------------------------------
# Read Models
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class CommitmentUpdate:
    id: str
    commitment_id: str
    note: str
    new_status: str | None
    author_board_member_id: str | None
    created_at: datetime
    workspace_id: str
    #: Who was signed in. `author_board_member_id` is whom it is said for.
    written_by: str | None


@dataclass(frozen=True)
class Delivery:
    """A send a person confirmed (`meridian/delivery.py` makes and moves them)."""

    id: str
    kind: str
    status: str
    recipient: str
    confirmed_by: str | None
    confirmed_at: datetime
    attempts: int
    last_error: str | None
    external_id: str | None
    external_url: str | None
    finished_at: datetime | None


@dataclass(frozen=True)
class Commitment:
    id: str
    decision_id: str
    resolution_id: str | None
    owner_board_member_id: str
    accountable_team: str | None
    title: str
    detail: str | None
    due_date: date | None
    status: str
    completed_at: datetime | None
    external_system: str | None
    external_task_id: str | None
    delivery_status: str
    delivery_attempts: int
    version: int
    created_at: datetime
    updated_at: datetime
    workspace_id: str
    #: Who may read this record: at least its decision's level. 0 is everyone.
    sensitivity: int
    updates: list[CommitmentUpdate]
    decision_title: str | None
    decision_status: str | None
    #: Newest first.
    deliveries: list[Delivery]

    @property
    def is_open(self) -> bool:
        """True while the commitment still represents outstanding work."""
        return self.status in (OPEN, IN_PROGRESS, BLOCKED)

    def is_overdue(self, *, today: date) -> bool:
        """True when the due date has passed and the work is not closed.

        Takes `today` rather than reading the clock: a value that changes under the
        caller makes a report irreproducible, and this is exactly the kind of number
        that ends up on a dashboard.
        """
        if self.due_date is None or not self.is_open:
            return False
        return self.due_date < today


def _row_to_update(row: dict) -> CommitmentUpdate:
    return CommitmentUpdate(
        id=str(row["id"]),
        commitment_id=str(row["commitment_id"]),
        note=row["note"],
        new_status=row["new_status"],
        author_board_member_id=(
            str(row["author_board_member_id"]) if row["author_board_member_id"] else None
        ),
        created_at=row["created_at"],
        workspace_id=str(row["workspace_id"]),
        written_by=row["written_by_name"],
    )


def _row_to_commitment(
    row: dict, updates: list[CommitmentUpdate], deliveries: list[Delivery] | None = None
) -> Commitment:
    return Commitment(
        id=str(row["id"]),
        decision_id=str(row["decision_id"]),
        resolution_id=str(row["resolution_id"]) if row["resolution_id"] else None,
        owner_board_member_id=str(row["owner_board_member_id"]),
        accountable_team=row["accountable_team"],
        title=row["title"],
        detail=row["detail"],
        due_date=row["due_date"],
        status=row["status"],
        completed_at=row["completed_at"],
        external_system=row["external_system"],
        external_task_id=row["external_task_id"],
        delivery_status=row["delivery_status"],
        delivery_attempts=row["delivery_attempts"],
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        workspace_id=str(row["workspace_id"]),
        sensitivity=row["sensitivity"],
        updates=updates,
        decision_title=row["decision_title"],
        decision_status=row["decision_status"],
        deliveries=deliveries or [],
    )


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _assert_active_member(conn, member_uuid: uuid.UUID) -> None:
    """Inactive and absent are conflated: both mean 'not assignable here'."""
    row = conn.execute(
        "SELECT active FROM board_member WHERE id = %s", (member_uuid,)
    ).fetchone()
    if row is None or not row["active"]:
        raise BoardMemberNotFound(str(member_uuid))


def _updates_statement(pick: str, params: tuple) -> tuple[str, tuple]:
    """The update trails of the commitments `pick` names."""
    return (
        "SELECT *, (SELECT name FROM principal WHERE id = commitment_update.written_by) AS written_by_name"
        f" FROM commitment_update WHERE commitment_id {pick} ORDER BY created_at ASC"
    ), params


def _deliveries_statement(pick: str, params: tuple) -> tuple[str, tuple]:
    """The sends of the commitments `pick` names."""
    return (
        "SELECT id, commitment_id, kind, status, recipient,"
        " (SELECT name FROM principal WHERE id = delivery.confirmed_by) AS confirmed_by, confirmed_at,"
        " attempts, last_error, external_id, external_url, finished_at"
        f" FROM delivery WHERE commitment_id {pick} ORDER BY confirmed_at DESC, id"
    ), params


def _deliveries_by_commitment(rows) -> dict[str, list[Delivery]]:
    out: dict[str, list[Delivery]] = {}
    for r in rows:
        values = {**r, "id": str(r["id"])}
        out.setdefault(str(values.pop("commitment_id")), []).append(Delivery(**values))
    return out


def _written(conn, row: dict) -> Commitment:
    """The whole commitment after a write, on the writer's own transaction."""
    one = ("= %s", (row["id"],))
    key = str(row["id"])
    return _row_to_commitment(
        row,
        updates=_updates_by_commitment(conn.execute(*_updates_statement(*one)).fetchall()).get(key, []),
        deliveries=_deliveries_by_commitment(conn.execute(*_deliveries_statement(*one)).fetchall()).get(key, []),
    )


def _updates_by_commitment(rows) -> dict[str, list[CommitmentUpdate]]:
    out: dict[str, list[CommitmentUpdate]] = {}
    for r in rows:
        u = _row_to_update(r)
        out.setdefault(u.commitment_id, []).append(u)
    return out


def _iso(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def _audit_commitment(conn, row: dict, action: str, actor_principal_id, workspace_id, **extra) -> None:
    """Records one `commitment` event inside the caller's transaction (#168).

    Shaped after `packs._audit_pack`, `minutes._audit_minutes` and
    `resolutions._audit_resolution`: same transaction as the mutation, called only after
    the write is confirmed, so a refusal — not found, stale version, terminal status, an
    inactive owner — has already raised and records nothing.

    The payload is the accountability core of FR-EXEC-01: which decision, who owns it,
    by when, and in what state. **`detail` is not carried.** It is free text, and who may
    read the audit trail is undecided (D7) — the same reason `minutes` and `resolutions`
    record `body_chars` rather than `body`. `title` is carried, as it is for packs and
    resolutions, because it is the handle a reader needs to know which commitment an
    event is about.
    """
    audit.record_audit_event(
        conn,
        aggregate_type="commitment",
        aggregate_id=row["id"],
        action=action,
        actor_principal_id=actor_principal_id,
        payload={
            "decision_id": str(row["decision_id"]),
            "resolution_id": str(row["resolution_id"]) if row["resolution_id"] else None,
            "owner_board_member_id": str(row["owner_board_member_id"]),
            "title": row["title"],
            "status": row["status"],
            "due_date": _iso(row["due_date"]),
            **extra,
        },
        workspace_id=workspace_id,
    )


# ---------------------------------------------------------------------------
# Public Operations
# ---------------------------------------------------------------------------

def create_commitment(
    decision_id: str,
    title: str,
    owner_board_member_id: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    resolution_id: str | None = None,
    accountable_team: str | None = None,
    detail: str | None = None,
    due_date: date | None = None,
    actor_principal_id: str | None = None,
) -> Commitment:
    """Creates an `open` commitment against `decision_id`, owned by a board member.

    `actor_principal_id` is optional for the same reason it is in `minutes.py` and
    `resolutions.py` — existing call sites predate the audit write. Both production
    callers supply it (the route here, and `resolutions.bridge_resolution_to_commitment`
    through `insert_commitment`); `test_commitments_audit_static.py` is what holds that
    true, not the signature.
    """
    with store.pg(workspace_id) as conn:
        return insert_commitment(
            conn, decision_id, title, owner_board_member_id,
            workspace_id=workspace_id, resolution_id=resolution_id,
            accountable_team=accountable_team, detail=detail, due_date=due_date,
            actor_principal_id=actor_principal_id, clearance=clearance,
        )


def insert_commitment(
    conn,
    decision_id: str,
    title: str,
    owner_board_member_id: str,
    *,
    workspace_id: str,
    clearance: int = 0,
    sensitivity: int = 0,
    resolution_id: str | None = None,
    accountable_team: str | None = None,
    detail: str | None = None,
    due_date: date | None = None,
    actor_principal_id: str | None = None,
    audit_extra: dict | None = None,
) -> Commitment:
    """`create_commitment` on the caller's open transaction, so a caller (the resolution
    bridge) can lock, check, insert and audit atomically. `audit_extra` adds keys to the
    one `created` event's payload (the bridge marks itself there rather than writing a
    second event for the same act). The commitment is never less restricted than its decision."""
    if not title or not title.strip():
        raise CommitmentValidationError("title must not be empty")

    dec_uuid = uuid.UUID(str(decision_id))
    owner_uuid = uuid.UUID(str(owner_board_member_id))
    res_uuid = uuid.UUID(str(resolution_id)) if resolution_id else None

    # RLS-scoped existence checks. The composite FKs would also reject a
    # cross-workspace id, but as a ForeignKeyViolation — callers should not have
    # to catch psycopg exceptions to handle a missing parent.
    decision = conn.execute(
        "SELECT sensitivity, status, title FROM decision WHERE id = %s AND sensitivity <= %s FOR SHARE",
        (dec_uuid, clearance),
    ).fetchone()
    if decision is None:
        raise DecisionNotFound(str(decision_id))
    if decision["status"] in ("rejected", "superseded", "withdrawn"):
        raise CommitmentLockedError(
            f"The board's decision is {decision['status']}, so no work can be added to it."
        )

    _assert_active_member(conn, owner_uuid)

    if res_uuid is not None:
        res = conn.execute(
            "SELECT decision_id FROM resolution WHERE id = %s", (res_uuid,)
        ).fetchone()
        if res is None:
            raise ResolutionNotFound(str(resolution_id))
        # A commitment's evidence pointer must lead back to its own source.
        # Nothing in the schema prevents citing an unrelated resolution, and a
        # wrong citation is worse than none: it looks like provenance.
        if str(res["decision_id"]) != str(dec_uuid):
            raise CommitmentValidationError(
                f"resolution {resolution_id} does not belong to decision {decision_id}"
            )

    row = conn.execute(
        """
        INSERT INTO commitment
            (decision_id, resolution_id, owner_board_member_id, accountable_team,
             title, detail, due_date, status, sensitivity, workspace_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s, 'open', %s, %s)
        RETURNING *
        """,
        (
            dec_uuid,
            res_uuid,
            owner_uuid,
            accountable_team.strip() if accountable_team and accountable_team.strip() else None,
            title.strip(),
            detail.strip() if detail and detail.strip() else None,
            due_date,
            max(sensitivity, decision["sensitivity"]),
            workspace_id,
        ),
    ).fetchone()

    _audit_commitment(conn, row, "created", actor_principal_id, workspace_id, **(audit_extra or {}))

    # Work now exists, so a recorded "no work needed" no longer holds.
    if conn.execute(
        "UPDATE decision_no_work SET lifted_by = %s, lifted_at = now()"
        " WHERE decision_id = %s AND lifted_at IS NULL RETURNING id",
        (actor_principal_id, dec_uuid),
    ).fetchone():
        audit.record_audit_event(
            conn, aggregate_type="decision", aggregate_id=dec_uuid, action="updated",
            actor_principal_id=actor_principal_id, payload={"no_work": "lifted"}, workspace_id=workspace_id,
        )

    return _row_to_commitment(
        {**row, "decision_title": decision["title"], "decision_status": decision["status"]}, updates=[]
    )


def get_commitment(
    commitment_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> Commitment:
    """Fetches one commitment with its update trail."""
    c_uuid = uuid.UUID(str(commitment_id))
    theirs = ("IN (SELECT id FROM commitment WHERE id = %s AND sensitivity <= %s)", (c_uuid, clearance))
    found, updates, sent = store.read(
        workspace_id,
        (f"SELECT {_COLUMNS} FROM commitment WHERE id = %s AND sensitivity <= %s",
         (clearance, clearance, c_uuid, clearance)),
        _updates_statement(*theirs),
        _deliveries_statement(*theirs),
    )
    row = found.fetchone()
    if row is None:
        raise CommitmentNotFound(str(commitment_id))
    return _row_to_commitment(
        row,
        updates=_updates_by_commitment(updates.fetchall()).get(str(c_uuid), []),
        deliveries=_deliveries_by_commitment(sent.fetchall()).get(str(c_uuid), []),
    )


def list_commitments(
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    decision_id: str | None = None,
    owner_board_member_id: str | None = None,
    status: str | None = None,
    open_only: bool = False,
    brief: bool = False,
    meeting_id: str | None = None,
) -> list[Commitment]:
    """Returns commitments, soonest due first, then newest.

    `meeting_id` gives those whose decision that meeting took, and only by a decision the caller may read.

    `brief` gives the same records in the same order as rows without detail and trail.

    `open_only` selects outstanding work (`open`, `in_progress`, `blocked`) — the
    question a board actually asks, which no single status answers.
    """
    columns = "id, decision_id, resolution_id, owner_board_member_id, title, status, due_date, sensitivity, version" if brief else _COLUMNS
    query = f"SELECT {columns} FROM commitment WHERE sensitivity <= %s"
    named = [] if brief else [clearance, clearance]  # what the columns themselves take
    params: list = [*named, clearance]

    if decision_id is not None:
        query += " AND decision_id = %s"
        params.append(uuid.UUID(str(decision_id)))

    if meeting_id is not None:
        query += " AND decision_id IN (SELECT id FROM decision WHERE meeting_id = %s AND sensitivity <= %s)"
        params += [uuid.UUID(str(meeting_id)), clearance]

    # Whose trails to read, in the same trip. Only by what never changes on a commitment: one that
    # changed owner or status between the two statements must not come back with no trail.
    theirs = (f"IN (SELECT id{query.removeprefix(f'SELECT {columns}')})", tuple(params[len(named):]))

    if owner_board_member_id is not None:
        query += " AND owner_board_member_id = %s"
        params.append(uuid.UUID(str(owner_board_member_id)))

    if status is not None:
        if status not in COMMITMENT_STATUSES:
            raise CommitmentValidationError(f"unknown commitment status: {status!r}")
        query += " AND status = %s"
        params.append(status)

    if open_only:
        query += " AND status IN ('open', 'in_progress', 'blocked')"

    # NULLS LAST so undated work sorts after dated work rather than ahead of it —
    # a commitment with no deadline is not the most urgent thing on the list.
    order = "due_date ASC NULLS LAST, created_at DESC, id"

    if brief:
        return store.read(workspace_id, (f"{query} ORDER BY {order}", params))[0].fetchall()

    if owner_board_member_id is None and status is None and not open_only:
        found, trails, sent = store.read(
            workspace_id, (f"{query} ORDER BY {order}", params),
            _updates_statement(*theirs), _deliveries_statement(*theirs),
        )
        updates, sends = _updates_by_commitment(trails.fetchall()), _deliveries_by_commitment(sent.fetchall())
        return [
            _row_to_commitment(r, updates=updates.get(str(r["id"]), []), deliveries=sends.get(str(r["id"])))
            for r in found.fetchall()
        ]

    # Owner and status can change, so here one statement reads the records and their trails
    # together: only the trails that are shown, and from the same moment.
    found, sent = store.read(workspace_id, (f"""
        SELECT c.*, u.id AS u_id, u.note AS u_note, u.new_status AS u_new_status,
               u.author_board_member_id AS u_author, u.created_at AS u_created_at,
               (SELECT name FROM principal WHERE id = u.written_by) AS u_written_by
          FROM ({query}) c
          LEFT JOIN commitment_update u ON u.commitment_id = c.id
         ORDER BY {order}, u.created_at
    """, params), _deliveries_statement(*theirs))
    rows, sends = found.fetchall(), _deliveries_by_commitment(sent.fetchall())
    found_rows: dict[uuid.UUID, dict] = {}
    trail: dict[uuid.UUID, list[CommitmentUpdate]] = {}
    for r in rows:
        found_rows.setdefault(r["id"], r)
        if r["u_id"] is not None:
            trail.setdefault(r["id"], []).append(_row_to_update({
                "id": r["u_id"], "commitment_id": r["id"], "note": r["u_note"], "new_status": r["u_new_status"],
                "author_board_member_id": r["u_author"], "created_at": r["u_created_at"],
                "workspace_id": r["workspace_id"], "written_by_name": r["u_written_by"],
            }))
    return [
        _row_to_commitment(r, updates=trail.get(i, []), deliveries=sends.get(str(i)))
        for i, r in found_rows.items()
    ]


def page_commitments(
    *,
    limit: int,
    today: date,
    after: str | None = None,
    statuses: list[str] | None = None,
    open_only: bool = False,
    overdue_only: bool = False,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
) -> dict:
    """One page, soonest due first, then newest. Overdue is open and due before `today`.

    `counts` (by status) and `overdue` are over every commitment this reader may see, whatever the
    filter; `total` is how many the filter leaves. `next` is None on the last page.
    """
    wanted = sorted(set(statuses or []))
    if unknown := [s for s in wanted if s not in COMMITMENT_STATUSES]:
        raise CommitmentValidationError(f"unknown commitment status: {unknown[0]!r}")
    still_open = ("open", "in_progress", "blocked")
    late = f"status IN {still_open} AND due_date < %s"
    query = f"SELECT {_COLUMNS} FROM commitment WHERE sensitivity <= %s"
    params: list = [clearance, clearance, clearance]
    if wanted:
        query += " AND status = ANY(%s)"
        params.append(wanted)
    if open_only:
        query += f" AND status IN {still_open}"
    if overdue_only:
        query += f" AND {late}"
        params.append(today)
    if after:
        due, made, last = paging.read_cursor(after, paging.day_or_never, paging.moment, paging.record_id,
                                             error=CommitmentValidationError)
        query += (" AND (coalesce(due_date, 'infinity') > %s::date OR (coalesce(due_date, 'infinity') = %s::date"
                  " AND (created_at < %s OR (created_at = %s AND id > %s))))")
        params += [due, due, made, made, last]
    query += " ORDER BY due_date ASC NULLS LAST, created_at DESC, id LIMIT %s"
    found, counted = store.read(
        workspace_id,
        (query, [*params, limit + 1]),
        (f"SELECT status, count(*) AS n, count(*) FILTER (WHERE {late}) AS late FROM commitment"
         " WHERE sensitivity <= %s GROUP BY status", (today, clearance)),
    )
    rows = found.fetchall()
    tallies = counted.fetchall()
    more, rows = len(rows) > limit, rows[:limit]
    # By the ids that were picked: one that changed meanwhile still has its trail.
    updates, sends = {}, {}
    if rows:
        theirs = ("= ANY(%s)", ([r["id"] for r in rows],))
        trails, sent = store.read(workspace_id, _updates_statement(*theirs), _deliveries_statement(*theirs))
        updates, sends = _updates_by_commitment(trails.fetchall()), _deliveries_by_commitment(sent.fetchall())
    last = rows[-1] if rows else None
    return {
        "items": [
            _row_to_commitment(r, updates=updates.get(str(r["id"]), []), deliveries=sends.get(str(r["id"])))
            for r in rows
        ],
        "total": sum(
            t["late" if overdue_only else "n"] for t in tallies
            if (not wanted or t["status"] in wanted) and (not open_only or t["status"] in still_open)
        ),
        "counts": {t["status"]: t["n"] for t in tallies},
        "overdue": sum(t["late"] for t in tallies),
        "next": f"{last['due_date'] or ''}|{last['created_at'].isoformat()}|{last['id']}" if more else None,
    }


def my_commitments(
    *, today: date, principal_id: str, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> dict:
    """The caller's own open work that needs a look, soonest due first, and why (FR-EXEC-04)."""
    company, found = store.read(
        workspace_id,
        ("SELECT reminder_days FROM workspace WHERE id = %s", (workspace_id,)),
        ("""
         SELECT c.id, c.title, c.status, c.due_date, c.decision_id, d.title AS decision_title,
                d.status AS decision_status,
                c.due_date < %s AS overdue,
                c.due_date BETWEEN %s AND %s::date + w.reminder_days AS due_soon,
                EXISTS (SELECT 1 FROM record_correction r
                         WHERE r.commitment_id = c.id AND r.corrected_by IS DISTINCT FROM %s
                           AND r.corrected_at > now() - make_interval(days => w.reminder_days))
                OR EXISTS (SELECT 1 FROM commitment_update u
                            WHERE u.commitment_id = c.id AND u.written_by <> %s
                              AND u.created_at > now() - make_interval(days => w.reminder_days)) AS changed
           FROM commitment c
           JOIN workspace w ON w.id = c.workspace_id
           LEFT JOIN decision d ON d.id = c.decision_id AND d.sensitivity <= %s
          WHERE c.sensitivity <= %s AND c.status IN ('open', 'in_progress', 'blocked')
            AND c.owner_board_member_id IN (SELECT id FROM board_member WHERE principal_id = %s)
          ORDER BY c.due_date, c.created_at DESC, c.id
         """, (today, today, today, principal_id, principal_id, clearance, clearance, principal_id)),
    )
    items = []
    for r in found.fetchall():
        reasons = [name for name, holds in (
            ("overdue", r["overdue"]),
            ("due_soon", r["due_soon"]),
            ("blocked", r["status"] == BLOCKED),
            ("changed", r["changed"]),
            ("decision_replaced", r["decision_status"] == "superseded"),
            ("decision_dropped", r["decision_status"] in ("rejected", "withdrawn")),
        ) if holds]
        if reasons:
            items.append({
                "id": str(r["id"]), "title": r["title"], "status": r["status"], "due_date": r["due_date"],
                "decision_id": str(r["decision_id"]), "decision_title": r["decision_title"], "reasons": reasons,
            })
    return {"items": items, "reminder_days": company.fetchone()["reminder_days"]}


def update_commitment(
    commitment_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    reason: str,
    title=_UNSET,
    detail=_UNSET,
    due_date=_UNSET,
    accountable_team=_UNSET,
    owner_board_member_id=_UNSET,
    actor_principal_id: str | None = None,
) -> Commitment:
    """Corrects an open commitment's details under optimistic concurrency.

    `reason` and the values being replaced are kept (`corrections.record`).

    Terminal commitments are immutable: a completed or cancelled record is history,
    and rewriting its owner or deadline after the fact would falsify what was agreed.
    """
    fields = {
        "title": title,
        "detail": detail,
        "due_date": due_date,
        "accountable_team": accountable_team,
        "owner_board_member_id": owner_board_member_id,
    }
    if all(v is _UNSET for v in fields.values()):
        raise CommitmentValidationError("no fields to update")

    if not reason or not reason.strip():
        raise CommitmentValidationError("reason must not be empty")

    if title is not _UNSET and (not title or not title.strip()):
        raise CommitmentValidationError("title must not be empty")

    c_uuid = uuid.UUID(str(commitment_id))

    with store.pg(workspace_id) as conn:
        # The old values are read for the correction and the audit payload below: the row
        # after the UPDATE does not say who owned it or by when it was due *before*.
        current = conn.execute(
            "SELECT status, version, title, detail, accountable_team, owner_board_member_id, due_date"
            " FROM commitment WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (c_uuid, clearance),
        ).fetchone()
        if current is None:
            raise CommitmentNotFound(str(commitment_id))

        if current["version"] != expected_version:
            raise StaleCommitmentError(
                f"commitment {commitment_id}: expected version {expected_version}, "
                f"current {current['version']}"
            )

        if not _ALLOWED_TRANSITIONS[current["status"]]:
            raise CommitmentLockedError(
                f"cannot edit a commitment in terminal status {current['status']!r}"
            )

        sets, params = [], []
        if title is not _UNSET:
            sets.append("title = %s")
            params.append(title.strip())
        if detail is not _UNSET:
            sets.append("detail = %s")
            params.append(detail.strip() if detail and detail.strip() else None)
        if due_date is not _UNSET:
            sets.append("due_date = %s")
            params.append(due_date)
        if accountable_team is not _UNSET:
            sets.append("accountable_team = %s")
            params.append(
                accountable_team.strip()
                if accountable_team and accountable_team.strip()
                else None
            )
        if owner_board_member_id is not _UNSET:
            owner_uuid = uuid.UUID(str(owner_board_member_id))
            _assert_active_member(conn, owner_uuid)
            sets.append("owner_board_member_id = %s")
            params.append(owner_uuid)

        params.extend([c_uuid, expected_version, clearance, clearance])
        row = conn.execute(
            f"""
            UPDATE commitment
               SET {', '.join(sets)}, version = version + 1, updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING {_COLUMNS}
            """,
            params,
        ).fetchone()

        if row is None:
            raise StaleCommitmentError(f"commitment {commitment_id}: concurrent modification")

        # `changed_fields` names what the caller supplied, derived the same way the SET
        # clause above is, so it cannot name a field the statement did not write.
        #
        # Owner and deadline also carry their prior values. They are what a commitment
        # *is* — who owes it and by when — and a reassigned owner or a moved deadline
        # that the trail records only as "updated" is the quiet renegotiation this
        # object exists to make visible. The other fields are descriptive and carry
        # their name only.
        changed = [name for name, value in fields.items() if value is not _UNSET]
        moved = corrections.differences(current, row, changed)
        if not moved:
            raise CommitmentValidationError("nothing was changed")
        corrections.record(
            conn, "commitment", c_uuid, moved, reason,
            actor_principal_id=actor_principal_id, workspace_id=workspace_id,
        )
        prior = {}
        if owner_board_member_id is not _UNSET:
            prior["from_owner_board_member_id"] = str(current["owner_board_member_id"])
        if due_date is not _UNSET:
            prior["from_due_date"] = _iso(current["due_date"])
        _audit_commitment(
            conn, row, "updated", actor_principal_id, workspace_id,
            changed_fields=changed, **prior,
        )

        written = _written(conn, row)

    return written


def commitment_history(
    commitment_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> corrections.History:
    """Where a commitment came from and how it was corrected, for whoever may read it."""
    c_uuid = uuid.UUID(str(commitment_id))
    history = corrections.history(
        workspace_id, "commitment", c_uuid, clearance,
        "SELECT 1 FROM commitment WHERE id = %s AND sensitivity <= %s", (c_uuid, clearance),
    )
    if history is None:
        raise CommitmentNotFound(str(commitment_id))
    return history


def record_update(
    commitment_id: str,
    note: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    new_status: str | None = None,
    author_board_member_id: str | None = None,
    actor_principal_id: str | None = None,
) -> Commitment:
    """Appends a progress note, optionally moving the commitment to `new_status`.

    This is the only way the status changes. Progress and the reason for it are
    recorded together, so the trail can never contain a state change with no account
    of why it happened — which is the difference between a status field and a record.
    """
    if not note or not note.strip():
        raise CommitmentValidationError("note must not be empty")

    if new_status is not None and new_status not in COMMITMENT_STATUSES:
        raise CommitmentValidationError(f"unknown commitment status: {new_status!r}")

    c_uuid = uuid.UUID(str(commitment_id))
    author_uuid = uuid.UUID(str(author_board_member_id)) if author_board_member_id else None

    with store.pg(workspace_id) as conn:
        current = conn.execute(
            "SELECT status, version, owner_board_member_id FROM commitment WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (c_uuid, clearance),
        ).fetchone()
        if current is None:
            raise CommitmentNotFound(str(commitment_id))

        from meridian import board_members
        # A director reports on their own work (Devguru, 2027-01-02). Calling it off is for an editor.
        editor = board_members.assert_may_act_for(
            conn, member_id=current["owner_board_member_id"], actor_principal_id=actor_principal_id
        )
        if new_status == CANCELLED and not editor:
            raise board_members.ActingForMemberDenied("only a founder, an admin or an exec may cancel work")

        if current["version"] != expected_version:
            raise StaleCommitmentError(
                f"commitment {commitment_id}: expected version {expected_version}, "
                f"current {current['version']}"
            )

        allowed = _ALLOWED_TRANSITIONS[current["status"]]
        if not allowed:
            raise CommitmentLockedError(
                f"cannot update a commitment in terminal status {current['status']!r}"
            )

        if new_status is not None and new_status not in allowed:
            raise CommitmentLockedError(
                f"cannot move a commitment from {current['status']!r} to {new_status!r}"
            )

        if author_uuid is not None:
            _assert_active_member(conn, author_uuid)
            board_members.assert_may_act_for(
                conn, member_id=author_uuid, actor_principal_id=actor_principal_id,
            )

        conn.execute(
            """
            INSERT INTO commitment_update
                (commitment_id, note, new_status, author_board_member_id, written_by, workspace_id)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (c_uuid, note.strip(), new_status, author_uuid, actor_principal_id, workspace_id),
        )

        if new_status is not None:
            row = conn.execute(
                f"""
                UPDATE commitment
                   SET status = %s,
                       completed_at = CASE WHEN %s = 'completed' THEN now() ELSE completed_at END,
                       version = version + 1,
                       updated_at = now()
                 WHERE id = %s AND version = %s
                RETURNING {_COLUMNS}
                """,
                (new_status, new_status, c_uuid, expected_version, clearance, clearance),
            ).fetchone()
        else:
            row = conn.execute(
                f"""
                UPDATE commitment
                   SET version = version + 1, updated_at = now()
                 WHERE id = %s AND version = %s
                RETURNING {_COLUMNS}
                """,
                (c_uuid, expected_version, clearance, clearance),
            ).fetchone()

        if row is None:
            raise StaleCommitmentError(f"commitment {commitment_id}: concurrent modification")

        # `actor_principal_id` was absent here, so every progress event this module has
        # written is ANONYMOUS. `author_board_member_id` does not fill that gap: it is
        # optional, it names a board member rather than an authenticated principal, and
        # it is supplied by the caller in the request body — so it records whom the
        # update is attributed TO, not who submitted it. Same distinction as
        # `board_member_id` on a resolution vote.
        #
        # The note's words stay out of the trail; older events still carry them.
        audit.record_audit_event(
            conn,
            aggregate_type="commitment",
            aggregate_id=c_uuid,
            action="status_changed" if new_status is not None else "updated",
            actor_principal_id=actor_principal_id,
            payload={"new_status": new_status, "note_chars": len(note.strip())},
            workspace_id=workspace_id,
        )

        written = _written(conn, row)

    return written


def record_delivery_attempt(
    commitment_id: str,
    delivery_status: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    external_system: str | None = None,
    external_task_id: str | None = None,
    conn: store.psycopg.Connection | None = None,
) -> Commitment:
    """Records the outcome of an external dispatch. Retry STATE only — P2 dispatches nothing.

    `delivered` requires both an external system and task id. That is also a CHECK
    constraint in `0015_commitment`; it is validated here as well so callers get a
    domain error rather than an IntegrityError, but the constraint is what makes
    FR-EXEC-03 hold against writes that never reach this function.

    `delivery_attempts` increments on every call including success, because the count
    is "how many times we tried", not "how many times we failed".
    """
    if delivery_status not in DELIVERY_STATUSES:
        raise CommitmentValidationError(f"unknown delivery status: {delivery_status!r}")

    c_uuid = uuid.UUID(str(commitment_id))

    def _do_record(active_conn):
        current = active_conn.execute(
            """
            SELECT version, external_system, external_task_id
              FROM commitment WHERE id = %s FOR UPDATE
            """,
            (c_uuid,),
        ).fetchone()
        if current is None:
            raise CommitmentNotFound(str(commitment_id))

        if current["version"] != expected_version:
            raise StaleCommitmentError(
                f"commitment {commitment_id}: expected version {expected_version}, "
                f"current {current['version']}"
            )

        system = external_system if external_system is not None else current["external_system"]
        task_id = external_task_id if external_task_id is not None else current["external_task_id"]

        if delivery_status == DELIVERED and (not task_id or not system):
            raise CommitmentValidationError(
                "cannot mark delivery as 'delivered' without an external_system and "
                "external_task_id; a delivery that cannot be reconciled is not a delivery"
            )

        row = active_conn.execute(
            f"""
            UPDATE commitment
               SET delivery_status = %s,
                   external_system = %s,
                   external_task_id = %s,
                   delivery_attempts = delivery_attempts + 1,
                   version = version + 1,
                   updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING {_COLUMNS}
            """,
            # No reader here, so a restricted decision stays unnamed.
            (delivery_status, system, task_id, c_uuid, expected_version, 0, 0),
        ).fetchone()

        if row is None:
            raise StaleCommitmentError(f"commitment {commitment_id}: concurrent modification")

        return _written(active_conn, row)

    if conn is not None:
        return _do_record(conn)
    else:
        with store.pg(workspace_id) as active_conn:
            return _do_record(active_conn)
