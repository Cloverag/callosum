"""Decision domain — product-domain aggregate (Meridian P2, checkpoint 4).

This module owns formal strategic decisions and director stances. Decisions hang off a parent
Meeting aggregate and optional AgendaItem. Approved decisions are immutable historical records;
modifying an approved decision outcome requires creating a new decision via `supersede_decision`.

Design contract:
  - All database operations execute through `store.pg(workspace_id)` under `callosum_app` role,
    so Row-Level Security automatically enforces tenant isolation.
  - Allowed status set: ('proposed', 'approved', 'rejected', 'superseded', 'deferred',
    'withdrawn').
  - Allowed director stances: ('SUPPORTED', 'OPPOSED', 'APPROVED', 'REQUESTED').
  - State machine: `proposed` -> `approved` | `rejected` | `deferred` | `withdrawn`. Direct status changes on
    `approved` are disallowed; an `approved` decision becomes `superseded` only when the
    replacement proposed through `supersede_decision` is itself approved.
  - A finished meeting takes no new decisions, edits or stances, but what it left open can
    still be settled, and what it approved can be replaced by a later meeting.
  - Every update/transition/supersession is version-guarded by optimistic concurrency.
  - Evidence is a document's own words a decision rests on. It may be added or marked removed in
    any status, and only by someone cleared for the whole document.
"""

import uuid
from contextlib import nullcontext
from dataclasses import dataclass
from datetime import date, datetime

import psycopg

from callosum import ingest, store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import audit, board_members, corrections, documents, paging
from meridian.meetings import MeetingNotFound

PROPOSED = "proposed"
APPROVED = "approved"
REJECTED = "rejected"
SUPERSEDED = "superseded"
DEFERRED = "deferred"
WITHDRAWN = "withdrawn"

DECISION_STATUSES = frozenset({PROPOSED, APPROVED, REJECTED, SUPERSEDED, DEFERRED, WITHDRAWN})

_ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    PROPOSED: frozenset({APPROVED, REJECTED, DEFERRED, WITHDRAWN}),
    APPROVED: frozenset(),  # Only exit is an approved replacement (supersede_decision) -> SUPERSEDED
    REJECTED: frozenset(),
    SUPERSEDED: frozenset(),
    DEFERRED: frozenset(),
    WITHDRAWN: frozenset(),
}

STANCE_SUPPORTED = "SUPPORTED"
STANCE_OPPOSED = "OPPOSED"
STANCE_APPROVED = "APPROVED"
STANCE_REQUESTED = "REQUESTED"

ALLOWED_STANCES = frozenset({STANCE_SUPPORTED, STANCE_OPPOSED, STANCE_APPROVED, STANCE_REQUESTED})

# Meeting statuses where decision creation/mutation is locked.
# Note: Diverges from agenda.py (which locks on `in_progress`) because decisions are
# recorded *during* live meetings, whereas meeting agenda structure is fixed once started.
_LOCKED_MEETING_STATUSES = frozenset({"completed", "cancelled"})

_UNSET = object()

#: A decision with the two names it only holds ids for. For SELECT and RETURNING alike.
_COLUMNS = (
    "decision.*, (SELECT name FROM principal WHERE id = decision.settled_by) AS settled_by_name,"
    " (SELECT full_name FROM board_member WHERE id = decision.owner_board_member_id) AS owner_name"
)

#: `documents.read_text`'s rule: every passage, or nothing. Takes the clearance twice.
_CLEARED_FOR_ALL = (
    "d.sensitivity <= %s AND NOT EXISTS (SELECT 1 FROM chunk c WHERE c.document_id = d.id AND c.sensitivity > %s)"
)

_NO_WORK_COLUMNS = "reason, (SELECT name FROM principal WHERE id = said_by) AS said_by, said_at"

_EVIDENCE_COLUMNS = (
    "id, document_id, (SELECT title FROM document WHERE id = document_id) AS document_title, quote,"
    " (SELECT name FROM principal WHERE id = added_by) AS added_by, added_at"
)


# ---------------------------------------------------------------------------
# Typed Domain Exceptions
# ---------------------------------------------------------------------------

class DecisionError(Exception):
    """Base class for decision-domain errors."""


class DecisionNotFound(DecisionError):
    """No decision with that ID is visible in this workspace."""


class DecisionLockedError(DecisionError):
    """The decision or parent meeting is in a locked/terminal state."""


class StaleDecisionError(DecisionError):
    """Optimistic-concurrency conflict: decision was modified since it was read."""


class DecisionValidationError(DecisionError):
    """Requested change violates domain rules (e.g. empty title, invalid status/stance)."""


# ---------------------------------------------------------------------------
# Read Models
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class DecisionStance:
    id: str
    decision_id: str
    workspace_id: str
    person_name: str
    #: Optional resolution of `person_name` to the board directory, added by
    #: `0012_board_member` as a composite `(board_member_id, workspace_id)` FK. The
    #: column has been selected all along — `SELECT *` fetched it and this dataclass
    #: dropped it — so a stance resolved to a director looked unresolved to every
    #: reader. Nullable forever: a stance recorded before the directory existed, or
    #: against someone not in it, is still a valid stance.
    board_member_id: str | None
    stance: str
    comment: str | None
    created_at: datetime
    updated_at: datetime
    #: What tells this person apart, when another one of that name took a position here too.
    person_note: str | None = None


@dataclass(frozen=True)
class Decision:
    id: str
    meeting_id: str
    agenda_item_id: str | None
    workspace_id: str
    title: str
    rationale: str | None
    status: str
    superseded_by_id: str | None
    version: int
    created_at: datetime
    updated_at: datetime
    #: Who may read this record: the level of the notes it came from, else 0 (everyone).
    sensitivity: int
    stances: list[DecisionStance]
    #: Positions above the reader's clearance. Without the count, a hidden objection would
    #: read as nobody objecting (ADR-018).
    withheld_stances: int
    topic: str | None
    requested_approval: str | None
    owner_board_member_id: str | None
    owner_name: str | None
    effective_date: date | None
    #: When an outcome was recorded, and the name of who recorded it.
    settled_at: datetime | None
    settled_by: str | None


@dataclass(frozen=True)
class Evidence:
    id: str
    document_id: str
    document_title: str
    quote: str
    added_by: str | None
    added_at: datetime


def _row_to_evidence(row: dict) -> Evidence:
    return Evidence(**{**row, "id": str(row["id"]), "document_id": str(row["document_id"])})


def _row_to_stance(row: dict) -> DecisionStance:
    return DecisionStance(
        id=str(row["id"]),
        decision_id=str(row["decision_id"]),
        workspace_id=str(row["workspace_id"]),
        person_name=row["person_name"],
        board_member_id=str(row["board_member_id"]) if row["board_member_id"] else None,
        stance=row["stance"],
        comment=row["comment"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        person_note=row.get("person_note"),
    )


def _row_to_decision(row: dict, stances: tuple[list[DecisionStance], int] = ([], 0)) -> Decision:
    return Decision(
        id=str(row["id"]),
        meeting_id=str(row["meeting_id"]),
        agenda_item_id=str(row["agenda_item_id"]) if row["agenda_item_id"] else None,
        workspace_id=str(row["workspace_id"]),
        title=row["title"],
        rationale=row["rationale"],
        status=row["status"],
        superseded_by_id=str(row["superseded_by_id"]) if row["superseded_by_id"] else None,
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        sensitivity=row["sensitivity"],
        stances=stances[0],
        withheld_stances=stances[1],
        topic=row["topic"],
        requested_approval=row["requested_approval"],
        owner_board_member_id=str(row["owner_board_member_id"]) if row["owner_board_member_id"] else None,
        owner_name=row["owner_name"],
        effective_date=row["effective_date"],
        settled_at=row["settled_at"],
        settled_by=row["settled_by_name"],
    )


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _assert_meeting_active(conn, meeting_id_uuid: uuid.UUID) -> None:
    """Verifies parent meeting exists and is active (not completed/cancelled)."""
    row = conn.execute(
        "SELECT status FROM meeting WHERE id = %s FOR SHARE", (meeting_id_uuid,)
    ).fetchone()
    if row is None:
        raise MeetingNotFound(str(meeting_id_uuid))
    if row["status"] in _LOCKED_MEETING_STATUSES:
        raise DecisionLockedError(
            f"cannot modify decisions for meeting in status {row['status']!r}"
        )


def _words(text: str | None) -> str | None:
    """Blank means unknown, which is stored as NULL."""
    return text.strip() or None if text else None


def _assert_active_owner(conn, owner: uuid.UUID) -> None:
    # Row-level security makes another workspace's member look missing.
    row = conn.execute("SELECT active FROM board_member WHERE id = %s", (owner,)).fetchone()
    if row is None:
        raise DecisionValidationError(f"board member {owner} not found")
    if not row["active"]:
        raise DecisionValidationError("that board member is no longer active")


def _stances_statement(pick: str, params: tuple, clearance: int) -> tuple[str, tuple]:
    """The stances of the decisions `pick` names: the positions this reader may see and,
    as rows of NULLs, those they may not. One statement, so the two agree.
    """
    return (
        f"""
        SELECT s.decision_id AS of_decision, v.*,
               CASE WHEN count(v.id) OVER (PARTITION BY s.decision_id, v.person_name) > 1
                    THEN coalesce(m.organization, m.role, 'not known which') END AS person_note
          FROM decision_stance s
          LEFT JOIN decision_stance v ON v.id = s.id AND v.sensitivity <= %s
          LEFT JOIN board_member m ON m.id = v.board_member_id
         WHERE s.decision_id {pick}
         ORDER BY s.created_at ASC
        """,
        (clearance, *params),
    )


def _fetch_stances_for_decisions(
    conn, decision_ids: list[uuid.UUID], clearance: int
) -> dict[str, tuple[list[DecisionStance], int]]:
    """Per decision, the positions this reader may see and how many they may not."""
    if not decision_ids:
        return {}
    return _stances_by_decision(conn.execute(*_stances_statement("= ANY(%s)", (decision_ids,), clearance)).fetchall())


def _stances_by_decision(rows) -> dict[str, tuple[list[DecisionStance], int]]:
    result: dict[str, tuple[list[DecisionStance], int]] = {}
    for r in rows:
        seen, withheld = result.get(str(r["of_decision"]), ([], 0))
        if r["id"] is None:
            withheld += 1
        else:
            seen.append(_row_to_stance(r))
        result[str(r["of_decision"])] = (seen, withheld)
    return result


# ---------------------------------------------------------------------------
# Public Operations
# ---------------------------------------------------------------------------

def _audit_decision(conn, row: dict, action: str, actor_principal_id, workspace_id, **extra) -> None:
    """Records one `decision` event inside the caller's transaction (#168).

    Same shape as `packs._audit_pack`: same transaction as the mutation, called only
    after the write is confirmed, so a refusal has already raised and records nothing.
    `rationale` is free text and stays out (who may read the trail is D7); its length
    goes in, as `body_chars` does for minutes and resolutions.
    """
    audit.record_audit_event(
        conn,
        aggregate_type="decision",
        aggregate_id=row["id"],
        action=action,
        actor_principal_id=actor_principal_id,
        payload={
            "meeting_id": str(row["meeting_id"]),
            "title": row["title"],
            "status": row["status"],
            "rationale_chars": len(row["rationale"] or ""),
            **extra,
        },
        workspace_id=workspace_id,
    )


def create_decision(
    meeting_id: str,
    title: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    sensitivity: int = 0,
    agenda_item_id: str | None = None,
    rationale: str | None = None,
    topic: str | None = None,
    requested_approval: str | None = None,
    owner_board_member_id: str | None = None,
    effective_date: date | None = None,
    actor_principal_id: str | None = None,
    conn: psycopg.Connection | None = None,
) -> Decision:
    """Creates a decision in `proposed` status attached to `meeting_id`.

    `actor_principal_id` is optional because the demo seed scripts are bootstrap paths
    with no authenticated caller (#166); every route passes it, and
    `test_decisions_audit_static.py` holds that true. `conn` joins the caller's open
    transaction instead of opening one.
    """
    if not title or not title.strip():
        raise DecisionValidationError("title must not be empty")

    meeting_uuid = uuid.UUID(str(meeting_id))
    agenda_uuid = uuid.UUID(str(agenda_item_id)) if agenda_item_id else None
    owner_uuid = uuid.UUID(str(owner_board_member_id)) if owner_board_member_id else None

    with nullcontext(conn) if conn else store.pg(workspace_id) as conn:
        _assert_meeting_active(conn, meeting_uuid)

        if agenda_uuid:
            ag_row = conn.execute(
                "SELECT meeting_id FROM agenda_item WHERE id = %s", (agenda_uuid,)
            ).fetchone()
            if ag_row is None:
                raise DecisionValidationError(f"agenda_item {agenda_item_id} not found")
            if ag_row["meeting_id"] != meeting_uuid:
                raise DecisionValidationError(
                    f"agenda_item {agenda_item_id} does not belong to meeting {meeting_id}"
                )

        if owner_uuid:
            _assert_active_owner(conn, owner_uuid)

        row = conn.execute(
            f"""
            INSERT INTO decision
                (meeting_id, agenda_item_id, title, rationale, status, sensitivity, workspace_id,
                 topic, requested_approval, owner_board_member_id, effective_date)
            VALUES (%s, %s, %s, %s, 'proposed', %s, %s, %s, %s, %s, %s)
            RETURNING {_COLUMNS}
            """,
            (
                meeting_uuid,
                agenda_uuid,
                title.strip(),
                _words(rationale),
                sensitivity,
                workspace_id,
                _words(topic),
                _words(requested_approval),
                owner_uuid,
                effective_date,
            ),
        ).fetchone()

        _audit_decision(conn, row, "created", actor_principal_id, workspace_id)

    return _row_to_decision(row)


def get_decision(
    decision_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> Decision:
    """Fetches a single decision with its director stances. Raises DecisionNotFound if missing
    or above `clearance`; the two are the same answer."""
    dec_uuid = uuid.UUID(str(decision_id))
    one = (f"SELECT {_COLUMNS} FROM decision WHERE id = %s AND sensitivity <= %s", (dec_uuid, clearance))
    found, stances = store.read(
        workspace_id,
        one,
        _stances_statement("IN (SELECT id FROM decision WHERE id = %s AND sensitivity <= %s)", one[1], clearance),
    )
    row = found.fetchone()
    if row is None:
        raise DecisionNotFound(str(decision_id))
    return _row_to_decision(row, stances=_stances_by_decision(stances.fetchall()).get(str(dec_uuid), ([], 0)))


def list_decisions(
    meeting_id: str | None = None,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    status: str | None = None,
    brief: bool = False,
) -> list[Decision]:
    """Decisions for one meeting, or for the whole workspace when none is named.

    `brief` gives the same records in the same order as rows without rationale and stances, for a
    page that only names or counts them.
    """
    columns = "id, meeting_id, title, status, superseded_by_id, created_at" if brief else _COLUMNS
    query = f"SELECT {columns} FROM decision WHERE sensitivity <= %s"
    params: list = [clearance]

    if meeting_id is not None:
        query += " AND meeting_id = %s"
        params.append(uuid.UUID(str(meeting_id)))

    # Whose stances to read, in the same trip. Only by what never changes on a decision: one that
    # changed status between the two statements must not come back with no stances.
    theirs = (f"IN (SELECT id{query.removeprefix(f'SELECT {columns}')})", tuple(params))

    if status is not None:
        if status not in DECISION_STATUSES:
            raise DecisionValidationError(f"unknown decision status: {status!r}")
        query += " AND status = %s"
        params.append(status)

    query += " ORDER BY created_at ASC, id"  # a tie in time keeps one order, as in the pages

    if brief:
        return store.read(workspace_id, (query, params))[0].fetchall()
    found, stances = store.read(workspace_id, (query, params), _stances_statement(*theirs, clearance))
    stances_map = _stances_by_decision(stances.fetchall())
    return [_row_to_decision(r, stances=stances_map.get(str(r["id"]), ([], 0))) for r in found.fetchall()]


def page_decisions(
    *,
    limit: int,
    after: str | None = None,
    statuses: list[str] | None = None,
    meeting_id: str | None = None,
    topic: str | None = None,
    owner_board_member_id: str | None = None,
    q: str | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
) -> dict:
    """One page in the order the board reads them: what still needs an outcome first, then by the
    day the board met, newest first.

    `counts` is by status over every decision the other filters leave this reader; `total` is how
    many the whole filter leaves. `next` is None on the last page.
    """
    wanted = sorted(set(statuses or []))
    if unknown := [s for s in wanted if s not in DECISION_STATUSES]:
        raise DecisionValidationError(f"unknown decision status: {unknown[0]!r}")
    where, params = "sensitivity <= %s", [clearance]
    for clause, value in (("meeting_id = %s", meeting_id), ("owner_board_member_id = %s", owner_board_member_id)):
        if value:
            where += f" AND {clause}"
            params.append(uuid.UUID(str(value)))
    if topic:
        where += " AND topic = %s"
        params.append(topic)
    if q and (q := q.strip()):
        typed = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where += " AND (words @@ websearch_to_tsquery('english', %s) OR title ILIKE %s OR topic ILIKE %s)"
        params += [q, typed, typed]
    counting = (f"SELECT status, count(*) AS n FROM decision WHERE {where} GROUP BY status", tuple(params))

    if wanted:
        where += " AND status = ANY(%s)"
        params.append(wanted)
    older = ""
    if after:
        flag, met, last = paging.read_cursor(after, int, paging.moment, paging.record_id, error=DecisionValidationError)
        older = "WHERE open < %s OR (open = %s AND (met < %s OR (met = %s AND id > %s)))"
        params += [bool(flag), bool(flag), met, met, last]
    order = "ORDER BY open DESC, met DESC, id"
    # The names are looked up for the page only, not for every decision that was sorted.
    query = f"""
        SELECT {_COLUMNS} FROM (
            SELECT * FROM (
                SELECT *, (status = 'proposed') AS open,
                       COALESCE((SELECT scheduled_start FROM meeting WHERE meeting.id = decision.meeting_id),
                                created_at) AS met
                  FROM decision WHERE {where}
            ) filtered {older} {order} LIMIT %s
        ) AS decision {order}
    """
    found, counted = store.read(workspace_id, (query, [*params, limit + 1]), counting)
    rows = found.fetchall()
    counts = {r["status"]: r["n"] for r in counted.fetchall()}
    more, rows = len(rows) > limit, rows[:limit]
    # By the ids that were picked: one that changed status meanwhile still has its stances.
    stances = _stances_by_decision(store.read(
        workspace_id, _stances_statement("= ANY(%s)", ([r["id"] for r in rows],), clearance)
    )[0].fetchall()) if rows else {}
    last = rows[-1] if rows else None
    return {
        "items": [_row_to_decision(r, stances=stances.get(str(r["id"]), ([], 0))) for r in rows],
        "total": sum(n for s, n in counts.items() if not wanted or s in wanted),
        "counts": counts,
        "next": f"{int(last['open'])}|{last['met'].isoformat()}|{last['id']}" if more else None,
    }


def list_topics(*, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0) -> list[str]:
    """The topics of the decisions this reader may see."""
    rows = store.read(workspace_id, (
        "SELECT DISTINCT topic FROM decision WHERE sensitivity <= %s AND topic IS NOT NULL ORDER BY topic",
        (clearance,),
    ))[0].fetchall()
    return [r["topic"] for r in rows]


def decision_record(decision_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0) -> dict:
    """A decision with what stands around it, and how much of that this reader may not see (ADR-018).

    A withheld thing comes back from SQL as a row of NULLs, so it is counted and never named.
    """
    dec_uuid = uuid.UUID(str(decision_id))
    seen = "SELECT id FROM decision WHERE id = %s AND sensitivity <= %s"
    one = (dec_uuid, clearance)
    found, stances, replaces, replaced_by, evidence, resolutions, commitments, no_work = store.read(
        workspace_id,
        (f"""
         SELECT {_COLUMNS},
                (SELECT title FROM meeting WHERE meeting.id = decision.meeting_id) AS meeting_title,
                (SELECT scheduled_start FROM meeting WHERE meeting.id = decision.meeting_id) AS meeting_date
           FROM decision WHERE id = %s AND sensitivity <= %s
         """, one),
        _stances_statement(f"IN ({seen})", one, clearance),
        (f"SELECT id, title, status FROM decision WHERE superseded_by_id IN ({seen}) AND sensitivity <= %s"
         " ORDER BY created_at, id", (*one, clearance)),
        (f"SELECT v.id, v.title, v.status FROM decision d"
         " LEFT JOIN decision v ON v.id = d.superseded_by_id AND v.sensitivity <= %s"
         f" WHERE d.id IN ({seen}) AND d.superseded_by_id IS NOT NULL", (clearance, *one)),
        (f"""
         SELECT v.* FROM decision_evidence e
           LEFT JOIN LATERAL (
                SELECT {_EVIDENCE_COLUMNS} FROM decision_evidence shown
                 WHERE shown.id = e.id
                   AND EXISTS (SELECT 1 FROM document d WHERE d.id = shown.document_id AND {_CLEARED_FOR_ALL})
           ) v ON true
          WHERE e.decision_id IN ({seen}) AND e.removed_at IS NULL
          ORDER BY e.added_at, e.id
         """, (clearance, clearance, *one)),
        (f"SELECT id, title, status FROM resolution WHERE decision_id IN ({seen}) ORDER BY created_at, id", one),
        (f"""
         SELECT v.id, v.title, v.status, v.due_date,
                (SELECT full_name FROM board_member WHERE board_member.id = v.owner_board_member_id) AS owner_name
           FROM commitment c
           LEFT JOIN commitment v ON v.id = c.id AND v.sensitivity <= %s
          WHERE c.decision_id IN ({seen})
          ORDER BY c.due_date, c.created_at, c.id
         """, (clearance, *one)),
        (f"SELECT {_NO_WORK_COLUMNS} FROM decision_no_work WHERE decision_id IN ({seen}) AND lifted_at IS NULL", one),
    )
    row = found.fetchone()
    if row is None:
        raise DecisionNotFound(str(decision_id))

    def split(cursor) -> tuple[list[dict], int]:
        rows = cursor.fetchall()
        shown = [{**r, "id": str(r["id"])} for r in rows if r["id"] is not None]
        return shown, len(rows) - len(shown)

    successor, successor_withheld = split(replaced_by)
    proof, proof_withheld = split(evidence)
    work, work_withheld = split(commitments)
    return {
        "decision": _row_to_decision(
            row, stances=_stances_by_decision(stances.fetchall()).get(str(dec_uuid), ([], 0))
        ),
        "meeting_title": row["meeting_title"],
        "meeting_date": row["meeting_date"],
        "replaces": split(replaces)[0],
        "replaced_by": successor[0] if successor else None,
        "replaced_by_withheld": successor_withheld > 0,
        "evidence": [_row_to_evidence(e) for e in proof],
        "evidence_withheld": proof_withheld,
        "resolutions": split(resolutions)[0],
        "commitments": work,
        "commitments_withheld": work_withheld,
        "no_work": no_work.fetchone(),
    }


def decisions_without_work(*, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0) -> dict:
    """Approved decisions with neither work nor a recorded reason for none, oldest first.

    Work the reader may not see still counts as work: they are never told there is none.
    """
    rows = store.read(workspace_id, (
        """
        SELECT v.* FROM decision d
          LEFT JOIN LATERAL (
               SELECT d.id, d.title, d.meeting_id,
                      (SELECT title FROM meeting WHERE meeting.id = d.meeting_id) AS meeting_title, d.settled_at
                WHERE d.sensitivity <= %s
          ) v ON true
         WHERE d.status = 'approved'
           AND NOT EXISTS (SELECT 1 FROM commitment c WHERE c.decision_id = d.id AND c.status <> 'cancelled')
           AND NOT EXISTS (SELECT 1 FROM decision_no_work n WHERE n.decision_id = d.id AND n.lifted_at IS NULL)
         ORDER BY d.settled_at NULLS FIRST, d.created_at, d.id
        """, (clearance,),
    ))[0].fetchall()
    items = [{**r, "id": str(r["id"]), "meeting_id": str(r["meeting_id"])} for r in rows if r["id"] is not None]
    return {"items": items, "withheld": len(rows) - len(items)}


def say_no_work(
    decision_id: str,
    reason: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> dict:
    """Records why an approved decision needs no work. Adding work, or `lift_no_work`, lifts it."""
    reason = _words(reason)
    if not reason or len(reason) > 1000:
        raise DecisionValidationError("reason must be 1 to 1000 characters")
    dec_uuid = uuid.UUID(str(decision_id))

    with store.pg(workspace_id) as conn:
        # FOR UPDATE: adding work holds the decision FOR SHARE, so the two cannot pass each other.
        decision = conn.execute(
            "SELECT status FROM decision WHERE id = %s AND sensitivity <= %s FOR UPDATE", (dec_uuid, clearance)
        ).fetchone()
        if decision is None:
            raise DecisionNotFound(str(decision_id))
        if decision["status"] != APPROVED:
            raise DecisionLockedError("Only an approved decision can be marked as needing no work.")
        # Work the caller may not see counts too, so the refusal does not say which it was.
        if conn.execute(
            "SELECT 1 FROM commitment WHERE decision_id = %s AND status <> 'cancelled' LIMIT 1", (dec_uuid,)
        ).fetchone():
            raise DecisionLockedError("This decision cannot be marked as needing no work.")
        if conn.execute(
            "SELECT 1 FROM decision_no_work WHERE decision_id = %s AND lifted_at IS NULL", (dec_uuid,)
        ).fetchone():
            raise DecisionLockedError("A reason for no work is already recorded.")
        row = conn.execute(
            "INSERT INTO decision_no_work (workspace_id, decision_id, reason, said_by) VALUES (%s, %s, %s, %s)"
            f" RETURNING {_NO_WORK_COLUMNS}",
            (workspace_id, dec_uuid, reason, actor_principal_id),
        ).fetchone()
        audit.record_audit_event(
            conn, aggregate_type="decision", aggregate_id=dec_uuid, action="recorded",
            actor_principal_id=actor_principal_id, payload={"no_work": "said", "reason_chars": len(reason)},
            workspace_id=workspace_id,
        )
    return row


def lift_no_work(
    decision_id: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> None:
    dec_uuid = uuid.UUID(str(decision_id))
    with store.pg(workspace_id) as conn:
        if conn.execute(
            "UPDATE decision_no_work SET lifted_by = %s, lifted_at = now() WHERE lifted_at IS NULL"
            " AND decision_id IN (SELECT id FROM decision WHERE id = %s AND sensitivity <= %s) RETURNING id",
            (actor_principal_id, dec_uuid, clearance),
        ).fetchone() is None:
            raise DecisionNotFound(str(decision_id))
        audit.record_audit_event(
            conn, aggregate_type="decision", aggregate_id=dec_uuid, action="updated",
            actor_principal_id=actor_principal_id, payload={"no_work": "lifted"}, workspace_id=workspace_id,
        )


def add_evidence(
    decision_id: str,
    document_id: str,
    quote: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> Evidence:
    """Records words from a document that a decision rests on, in any status.

    The words must be in the document, and what is kept is the document's own text for them.
    """
    dec_uuid = uuid.UUID(str(decision_id))
    # Before the transaction: it reads on a connection of its own, and holding two can starve the pool.
    text = documents.read_text(document_id, workspace_id=workspace_id, clearance=clearance)
    span = ingest.locate(quote, text)
    if span is None:
        raise DecisionValidationError("These words are not in that document. Copy them exactly.")

    with store.pg(workspace_id) as conn:
        decision = conn.execute(
            "SELECT id, meeting_id, title, status, rationale FROM decision"
            " WHERE id = %s AND sensitivity <= %s FOR SHARE",
            (dec_uuid, clearance),
        ).fetchone()
        if decision is None:
            raise DecisionNotFound(str(decision_id))

        row = conn.execute(
            f"""
            INSERT INTO decision_evidence
                (workspace_id, decision_id, document_id, quote, quote_start, quote_end, added_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            RETURNING {_EVIDENCE_COLUMNS}
            """,
            (workspace_id, dec_uuid, uuid.UUID(str(document_id)), text[span[0]:span[1]], *span, actor_principal_id),
        ).fetchone()
        if row is None:
            raise DecisionLockedError("That quote is already recorded for this decision.")

        _audit_decision(
            conn, decision, "updated", actor_principal_id, workspace_id,
            evidence_added=str(row["id"]), document_id=str(row["document_id"]), quote_chars=len(row["quote"]),
        )

    return _row_to_evidence(row)


def remove_evidence(
    decision_id: str,
    evidence_id: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> None:
    """Marks one piece of evidence as removed; the row stays. What the reader may not see is not found."""
    dec_uuid, ev_uuid = uuid.UUID(str(decision_id)), uuid.UUID(str(evidence_id))

    with store.pg(workspace_id) as conn:
        decision = conn.execute(
            "SELECT id, meeting_id, title, status, rationale FROM decision"
            " WHERE id = %s AND sensitivity <= %s FOR SHARE",
            (dec_uuid, clearance),
        ).fetchone()
        if decision is None:
            raise DecisionNotFound(str(decision_id))

        row = conn.execute(
            f"""
            UPDATE decision_evidence e SET removed_at = now(), removed_by = %s
             WHERE e.id = %s AND e.decision_id = %s AND e.removed_at IS NULL
               AND EXISTS (SELECT 1 FROM document d WHERE d.id = e.document_id AND {_CLEARED_FOR_ALL})
            RETURNING e.id, e.document_id
            """,
            (actor_principal_id, ev_uuid, dec_uuid, clearance, clearance),
        ).fetchone()
        if row is None:
            raise DecisionNotFound(str(evidence_id))

        _audit_decision(
            conn, decision, "updated", actor_principal_id, workspace_id,
            evidence_removed=str(row["id"]), document_id=str(row["document_id"]),
        )


def update_decision(
    decision_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    reason: str,
    title=_UNSET,
    rationale=_UNSET,
    topic=_UNSET,
    requested_approval=_UNSET,
    owner_board_member_id=_UNSET,
    effective_date=_UNSET,
    actor_principal_id: str | None = None,
) -> Decision:
    """Corrects the words, owner or effective date of a `proposed` decision under version concurrency.

    `reason` and the words being replaced are kept (`corrections.record`). Only decisions in `proposed` status can be edited directly. Raises DecisionLockedError
    if the decision is already approved/rejected/superseded.
    """
    if not reason or not reason.strip():
        raise DecisionValidationError("reason must not be empty")

    sets: list[str] = []
    params: list = []

    if title is not _UNSET:
        if not title or not title.strip():
            raise DecisionValidationError("title must not be empty")
        sets.append("title = %s")
        params.append(title.strip())

    for column, value in (
        ("rationale", rationale), ("topic", topic), ("requested_approval", requested_approval)
    ):
        if value is not _UNSET:
            sets.append(f"{column} = %s")
            params.append(_words(value))

    owner = _UNSET
    if owner_board_member_id is not _UNSET:
        owner = uuid.UUID(str(owner_board_member_id)) if owner_board_member_id else None
        sets.append("owner_board_member_id = %s")
        params.append(owner)

    if effective_date is not _UNSET:
        sets.append("effective_date = %s")
        params.append(effective_date)

    if not sets:
        raise DecisionValidationError("no fields to update")

    dec_uuid = uuid.UUID(str(decision_id))

    with store.pg(workspace_id) as conn:
        current = conn.execute(
            "SELECT meeting_id, status, version, title, rationale, topic, requested_approval, owner_board_member_id,"
            " effective_date FROM decision WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (dec_uuid, clearance),
        ).fetchone()

        if current is None:
            raise DecisionNotFound(str(decision_id))

        if current["version"] != expected_version:
            raise StaleDecisionError(
                f"decision {decision_id}: expected version {expected_version}, current {current['version']}"
            )

        if current["status"] != PROPOSED:
            raise DecisionLockedError(
                f"cannot update decision in status {current['status']!r}; approved decisions are immutable"
            )

        _assert_meeting_active(conn, current["meeting_id"])

        # An owner who has since left may stay; only a new choice must be active.
        if owner is not _UNSET and owner and owner != current["owner_board_member_id"]:
            _assert_active_owner(conn, owner)

        sets.append("version = version + 1")
        sets.append("updated_at = now()")
        params.extend([dec_uuid, expected_version])

        row = conn.execute(
            f"UPDATE decision SET {', '.join(sets)} WHERE id = %s AND version = %s RETURNING {_COLUMNS}",
            params,
        ).fetchone()

        if row is None:
            raise StaleDecisionError(f"decision {decision_id}: concurrent modification")

        changed = [
            n for n, v in (
                ("title", title), ("rationale", rationale), ("topic", topic),
                ("requested_approval", requested_approval), ("owner_board_member_id", owner_board_member_id),
                ("effective_date", effective_date),
            ) if v is not _UNSET
        ]
        moved = corrections.differences(current, row, changed)
        if not moved:
            raise DecisionValidationError("nothing was changed")
        corrections.record(
            conn, "decision", dec_uuid, moved, reason,
            actor_principal_id=actor_principal_id, workspace_id=workspace_id,
        )
        _audit_decision(conn, row, "updated", actor_principal_id, workspace_id, changed_fields=changed)

        stances = _fetch_stances_for_decisions(conn, [dec_uuid], clearance).get(str(dec_uuid), ([], 0))

    return _row_to_decision(row, stances=stances)


def decision_history(
    decision_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> corrections.History:
    """Where a decision came from and how it was corrected, for whoever may read it."""
    dec_uuid = uuid.UUID(str(decision_id))
    history = corrections.history(
        workspace_id, "decision", dec_uuid, clearance,
        "SELECT 1 FROM decision WHERE id = %s AND sensitivity <= %s", (dec_uuid, clearance),
    )
    if history is None:
        raise DecisionNotFound(str(decision_id))
    return history


def position_of(conn: psycopg.Connection, decision_id: uuid.UUID, member: uuid.UUID | None, name: str) -> dict | None:
    """The position this person already has on the decision.

    One kept by name alone is a board member's only when nobody else, now or before, was on the board
    under that name: it may be the other one's.
    """
    return conn.execute(
        "SELECT id, board_member_id, stance, sensitivity FROM decision_stance"
        " WHERE decision_id = %(d)s AND (board_member_id = %(m)s OR board_member_id IS NULL AND person_name = %(n)s"
        "   AND (%(m)s::uuid IS NULL OR NOT EXISTS"
        "     (SELECT 1 FROM board_member WHERE btrim(full_name) = %(n)s AND id <> %(m)s)))"
        " ORDER BY board_member_id NULLS LAST LIMIT 1",
        {"d": decision_id, "m": member, "n": name},
    ).fetchone()


def record_stance(
    decision_id: str,
    person_name: str | None,
    stance: str,
    *,
    board_member_id: str | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    sensitivity: int = 0,
    comment: str | None = None,
    actor_principal_id: str | None = None,
    conn: psycopg.Connection | None = None,
) -> DecisionStance:
    """Records or updates a person's stance (SUPPORTED, OPPOSED, APPROVED, REQUESTED).

    The person is a board member, by id or by a name that only one active member has, or somebody who is
    not on the board, by name. One position each (`0044`): a member who was renamed keeps theirs.

    Only decisions in `proposed` status can receive stance updates. Raises DecisionLockedError
    if the decision is not in `proposed` status or if the parent meeting is inactive (completed/cancelled).
    Raises DecisionValidationError if stance or person is invalid, or DecisionNotFound if missing.
    """
    name = (person_name or "").strip()
    if bool(name) == bool(board_member_id):
        raise DecisionValidationError("say whose position it is, by person_name or by board_member_id")

    if stance not in ALLOWED_STANCES:
        raise DecisionValidationError(f"unknown stance: {stance!r}")

    dec_uuid = uuid.UUID(str(decision_id))

    with nullcontext(conn) if conn else store.pg(workspace_id) as conn:
        dec = conn.execute(
            "SELECT meeting_id, status FROM decision WHERE id = %s AND sensitivity <= %s FOR SHARE",
            (dec_uuid, clearance),
        ).fetchone()

        if dec is None:
            raise DecisionNotFound(str(decision_id))

        if dec["status"] != PROPOSED:
            raise DecisionLockedError(
                f"cannot record stance for decision in status {dec['status']!r}; stances are locked on non-proposed decisions"
            )

        _assert_meeting_active(conn, dec["meeting_id"])
        by, value = ("id", uuid.UUID(str(board_member_id))) if board_member_id else ("btrim(full_name)", name)
        members = conn.execute(f"SELECT id, full_name FROM board_member WHERE {by} = %s AND active", (value,)).fetchall()
        if board_member_id and not members:
            raise DecisionValidationError("Choose an active board member.")
        if len(members) > 1:
            raise DecisionValidationError(f"Two people on the board are called {name}. Say which one, by board_member_id.")
        member = members[0]["id"] if members else None
        name = members[0]["full_name"].strip() if members else name
        board_members.assert_may_act_for(
            # Not by name when the seat is known: a namesake's seat is not theirs.
            conn, member_id=member, full_name=None if member else name, actor_principal_id=actor_principal_id
        )

        # Read the prior stance before the upsert overwrites it. The audit event is
        # only worth writing if it records what changed, and after `ON CONFLICT DO
        # UPDATE` the old value is gone.
        previous = position_of(conn, dec_uuid, member, name)

        if member is None and conn.execute(
            "SELECT 1 FROM decision_stance WHERE decision_id = %s AND person_name = %s AND board_member_id IS NOT NULL",
            (dec_uuid, name),
        ).fetchone():
            raise DecisionLockedError(f"{name} has left the board, so their position stays as it is")

        if previous and previous["sensitivity"] > clearance:
            raise DecisionLockedError(f"{name} already has a position you do not have access to")
        if previous and member and previous["board_member_id"] is None:
            conn.execute("UPDATE decision_stance SET board_member_id = %s WHERE id = %s", (member, previous["id"]))

        one = "board_member_id) WHERE board_member_id IS NOT NULL" if member else "person_name) WHERE board_member_id IS NULL"
        row = conn.execute(
            f"""
            INSERT INTO decision_stance
                (decision_id, person_name, board_member_id, stance, comment, sensitivity, workspace_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (decision_id, {one} DO UPDATE
               SET person_name = EXCLUDED.person_name,
                   stance = EXCLUDED.stance,
                   comment = EXCLUDED.comment,
                   -- What was closed stays closed: the form that records it again names no level.
                   sensitivity = greatest(decision_stance.sensitivity, EXCLUDED.sensitivity),
                   updated_at = now()
            RETURNING *
            """,
            (
                dec_uuid,
                name,
                member,
                stance,
                comment.strip() if comment and comment.strip() else None,
                sensitivity,
                workspace_id,
            ),
        ).fetchone()

        # Inside the same transaction and deliberately unguarded. `record_audit_event`
        # documents that it MUST run in the mutation's transaction so the two commit or
        # roll back together; wrapping it in `except Exception: pass` would keep the
        # stance and silently drop its audit record, which is the one outcome an
        # append-only trail exists to prevent.
        #
        # `action="voted"` rather than "created"/"updated": `aggregate_type` is
        # "decision" for the decision *and* its stances, so "created" would not
        # distinguish a stance being recorded from the decision itself being raised.
        # Whether it was a first stance or a change is carried by `old_stance`.
        audit.record_audit_event(
            conn,
            aggregate_type="decision",
            aggregate_id=dec_uuid,
            action="voted",
            # `person_name` is whose stance this is; the actor is who recorded it (#168).
            actor_principal_id=actor_principal_id,
            payload={
                "person_name": name,
                "old_stance": previous["stance"] if previous else None,
                "new_stance": stance,
            },
            workspace_id=workspace_id,
        )

    return _row_to_stance(row)


def _settle_replaced(conn, replacement: dict, actor_principal_id, workspace_id) -> None:
    """The decision `replacement` was proposed for stops being in force, or stays in force.

    Until the board approves the replacement the old decision stands. A deferred replacement keeps its
    link: it may be taken up again, and must then still replace the old one. A refused one is unlinked so
    another can be proposed. The trail keeps both.
    """
    if replacement["status"] == DEFERRED:
        return
    if replacement["status"] == APPROVED:
        change, action, key, held = "status = 'superseded'", "superseded", "new_decision_id", [APPROVED]
    else:
        # What was to be replaced points again at the deferred decision this one had taken over from, if it had.
        change = """superseded_by_id = CASE WHEN status = 'approved' THEN (SELECT d.id FROM decision d
                     WHERE d.superseded_by_id = decision.superseded_by_id AND d.status = 'deferred' LIMIT 1) END"""
        action, key, held = "updated", "refused_replacement_id", [APPROVED, DEFERRED]
    for old in conn.execute(
        f"""
        UPDATE decision SET {change}, version = version + 1, updated_at = now()
         WHERE superseded_by_id = %s AND status = ANY(%s)
        RETURNING *
        """,
        (replacement["id"], held),
    ).fetchall():
        _audit_decision(
            conn, old, action, actor_principal_id, workspace_id, **{key: str(replacement["id"])}
        )


def transition_decision_status(
    decision_id: str,
    new_status: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    effective_date: date | None = None,
    actor_principal_id: str | None = None,
) -> Decision:
    """Transitions decision status (e.g. proposed -> approved/rejected/deferred).

    Allowed after the meeting has ended: a decision left open would otherwise stay open for
    good. The audit event says when and by whom.
    """
    if new_status not in DECISION_STATUSES:
        raise DecisionValidationError(f"unknown decision status: {new_status!r}")

    if effective_date is not None and new_status != APPROVED:
        raise DecisionValidationError("only an approved decision takes an effective date")

    dec_uuid = uuid.UUID(str(decision_id))

    with store.pg(workspace_id) as conn:
        current = conn.execute(
            "SELECT meeting_id, status, version FROM decision WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (dec_uuid, clearance),
        ).fetchone()

        if current is None:
            raise DecisionNotFound(str(decision_id))

        if current["version"] != expected_version:
            raise StaleDecisionError(
                f"decision {decision_id}: expected version {expected_version}, current {current['version']}"
            )

        if new_status not in _ALLOWED_TRANSITIONS[current["status"]]:
            # `Locked`, not `Validation` — so this is a 409 like every other module's
            # illegal transition (#97). The request was well-formed and the *state*
            # refused it; there is no input for the caller to correct, so telling them
            # to fix and resend would have them resend forever.
            raise DecisionLockedError(
                f"cannot transition decision from {current['status']!r} to {new_status!r}"
            )
        if new_status in (APPROVED, REJECTED) and conn.execute(
            "SELECT 1 FROM meeting WHERE id = %s AND status = 'cancelled' FOR SHARE", (current["meeting_id"],)
        ).fetchone():
            raise DecisionLockedError(
                "The meeting was cancelled, so the board did not settle this there. "
                "Defer it, and take it up again at another meeting."
            )

        row = conn.execute(
            f"""
            UPDATE decision
               SET status = %s, settled_at = now(), settled_by = %s,
                   effective_date = COALESCE(%s, effective_date), version = version + 1, updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING {_COLUMNS}
            """,
            (new_status, actor_principal_id, effective_date, dec_uuid, expected_version),
        ).fetchone()

        if row is None:
            raise StaleDecisionError(f"decision {decision_id}: concurrent modification")

        # How a decision is approved or rejected; the resulting status alone cannot say
        # what it moved from.
        _audit_decision(
            conn, row, "status_changed", actor_principal_id, workspace_id,
            from_status=current["status"],
        )
        _settle_replaced(conn, row, actor_principal_id, workspace_id)

        stances = _fetch_stances_for_decisions(conn, [dec_uuid], clearance).get(str(dec_uuid), ([], 0))

    return _row_to_decision(row, stances=stances)


def supersede_decision(
    old_decision_id: str,
    new_title: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    meeting_id: str | None = None,
    agenda_item_id: str | None = None,
    rationale: str | None = None,
    topic: str | None = None,
    requested_approval: str | None = None,
    owner_board_member_id: str | None = None,
    effective_date: date | None = None,
    actor_principal_id: str | None = None,
) -> tuple[Decision, Decision]:
    """Proposes a replacement for an approved decision, or takes a deferred one up again.
    Returns `(new_decision, old_decision)`.

    A deferred decision stays deferred for good, so the record of the meeting that deferred
    it is not rewritten (owner decision, 2026-07-27); it only gains the link to the new one.

    The old decision points at the new one but stays `approved` until the new one is
    approved (`_settle_replaced`), so there is always a decision in force. `meeting_id` is
    the meeting that is replacing it, by default the one that made it; that meeting must
    still be open.
    """
    if not new_title or not new_title.strip():
        raise DecisionValidationError("new_title must not be empty")

    old_uuid = uuid.UUID(str(old_decision_id))
    agenda_uuid = uuid.UUID(str(agenda_item_id)) if agenda_item_id else None
    owner_uuid = uuid.UUID(str(owner_board_member_id)) if owner_board_member_id else None

    with store.pg(workspace_id) as conn:
        old_row = conn.execute(
            "SELECT meeting_id, status, version, sensitivity, superseded_by_id FROM decision"
            " WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (old_uuid, clearance),
        ).fetchone()

        if old_row is None:
            raise DecisionNotFound(str(old_decision_id))

        if old_row["version"] != expected_version:
            raise StaleDecisionError(
                f"decision {old_decision_id}: expected version {expected_version}, current {old_row['version']}"
            )

        if old_row["status"] not in (APPROVED, DEFERRED):
            raise DecisionValidationError(
                "only an approved decision can be replaced, and only a deferred one taken up again;"
                f" current status is {old_row['status']!r}"
            )

        # A decision in force whose replacement was put off can be given another one.
        if old_row["superseded_by_id"] is not None and not (
            old_row["status"] == APPROVED
            and conn.execute(
                "SELECT 1 FROM decision WHERE id = %s AND status = 'deferred'", (old_row["superseded_by_id"],)
            ).fetchone()
        ):
            raise DecisionLockedError(
                "a replacement for this decision is already proposed; settle that one first"
            )

        meeting_uuid = uuid.UUID(str(meeting_id)) if meeting_id else old_row["meeting_id"]
        _assert_meeting_active(conn, meeting_uuid)

        if agenda_uuid:
            ag_row = conn.execute(
                "SELECT meeting_id FROM agenda_item WHERE id = %s", (agenda_uuid,)
            ).fetchone()
            if ag_row is None:
                raise DecisionValidationError(f"agenda_item {agenda_item_id} not found")
            if ag_row["meeting_id"] != meeting_uuid:
                raise DecisionValidationError(
                    f"agenda_item {agenda_item_id} does not belong to meeting {meeting_uuid}"
                )

        if owner_uuid:
            _assert_active_owner(conn, owner_uuid)

        # 1. Create the new decision first to get its UUID
        new_row = conn.execute(
            f"""
            INSERT INTO decision
                (meeting_id, agenda_item_id, title, rationale, status, sensitivity, workspace_id,
                 topic, requested_approval, owner_board_member_id, effective_date)
            VALUES (%s, %s, %s, %s, 'proposed', %s, %s, %s, %s, %s, %s)
            RETURNING {_COLUMNS}
            """,
            (
                meeting_uuid,
                agenda_uuid,
                new_title.strip(),
                _words(rationale),
                old_row["sensitivity"],
                workspace_id,
                _words(topic),
                _words(requested_approval),
                owner_uuid,
                effective_date,
            ),
        ).fetchone()
        new_id = new_row["id"]

        # 2. Link the old decision to it. It stays in force until the new one is approved.
        updated_old = conn.execute(
            f"""
            UPDATE decision
               SET superseded_by_id = %s, version = version + 1, updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING {_COLUMNS}
            """,
            (new_id, old_uuid, expected_version),
        ).fetchone()

        if updated_old is None:
            raise StaleDecisionError("concurrent modification during supersession")

        # One event, on the OLD id, as `documents`, `minutes` and `resolutions` do.
        _audit_decision(
            conn, updated_old, "updated", actor_principal_id, workspace_id,
            proposed_replacement_id=str(new_id),
        )

        # The replacement that was put off gives way to this one. If this one is refused, `_settle_replaced` gives it
        # its place back; if it is approved, the old one cannot be taken up beside it.
        if old_row["status"] == APPROVED and old_row["superseded_by_id"] is not None:
            deferred = conn.execute(
                "UPDATE decision SET superseded_by_id = %s, version = version + 1, updated_at = now()"
                " WHERE id = %s AND status = 'deferred' RETURNING *",
                (new_id, old_row["superseded_by_id"]),
            ).fetchone()
            _audit_decision(conn, deferred, "updated", actor_principal_id, workspace_id, proposed_replacement_id=str(new_id))

        # What the deferred one was to replace is now to be replaced by this one.
        for row in conn.execute(
            """
            UPDATE decision SET superseded_by_id = %s, version = version + 1, updated_at = now()
             WHERE superseded_by_id = %s AND status = 'approved' RETURNING *
            """,
            (new_id, old_uuid),
        ).fetchall():
            _audit_decision(conn, row, "updated", actor_principal_id, workspace_id, proposed_replacement_id=str(new_id))

        old_stances = _fetch_stances_for_decisions(conn, [old_uuid], clearance).get(str(old_uuid), ([], 0))

    return _row_to_decision(new_row), _row_to_decision(updated_old, stances=old_stances)
