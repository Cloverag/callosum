"""Resolution domain — product-domain aggregate (Meridian P2, checkpoint 6).

This module owns formal resolutions and the votes cast on them. A resolution hangs off
the `Decision` that produced it.

A Decision is what the board concluded; a Resolution is the formal instrument recording
it. FR-EXEC-02 requires a draft action item, a formally adopted resolution, and an
external task to stay separable — this is the middle one.

Design contract:
  - All database operations execute through `store.pg(workspace_id)` under `callosum_app`
    role, so Row-Level Security automatically enforces tenant isolation.
  - Allowed status set: ('draft', 'adopted', 'rejected', 'superseded').
  - State machine: `draft` -> `adopted` | `rejected`. An adopted resolution is immutable;
    its only exit is `supersede_resolution`, which drafts a new version; the old one becomes
    `superseded` when that version is adopted.
  - Votes may only be cast or changed while the resolution is `draft`. Once adopted or
    rejected, the voting record is frozen — a board's voting record is the evidence for the
    outcome, so it cannot be editable after the outcome is recorded.
  - Every mutation is version-guarded by optimistic concurrency (`version = version + 1`).

Legal scope: NONE. `signing_state` is a single-value enum pinned to `not_applicable`.
Nothing here asserts that a resolution is legally executed; e-signature and jurisdiction
are P8.
"""

import uuid
from typing import Any
from dataclasses import dataclass
from datetime import date, datetime

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import audit, board_members

DRAFT = "draft"
ADOPTED = "adopted"
REJECTED = "rejected"
SUPERSEDED = "superseded"

RESOLUTION_STATUSES = frozenset({DRAFT, ADOPTED, REJECTED, SUPERSEDED})

_ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    DRAFT: frozenset({ADOPTED, REJECTED}),
    ADOPTED: frozenset(),  # Only exit is an adopted amendment (supersede_resolution) -> SUPERSEDED
    REJECTED: frozenset(),
    SUPERSEDED: frozenset(),
}

VOTE_FOR = "for"
VOTE_AGAINST = "against"
VOTE_ABSTAIN = "abstain"
VOTE_RECUSED = "recused"

ALLOWED_VOTES = frozenset({VOTE_FOR, VOTE_AGAINST, VOTE_ABSTAIN, VOTE_RECUSED})

# Votes that count toward the outcome. `abstain` and `recused` are recorded but do
# not weigh: an abstention is a deliberate non-vote, and a recusal is a declared
# conflict. Counting either as opposition would misreport the board.
_COUNTED_VOTES = frozenset({VOTE_FOR, VOTE_AGAINST})

# Standing states that may not cast a counted vote — DERIVED, not listed.
#
# The bug this replaces (#139) was a hardcoded `== "non_voting"`, written when
# `voting` had the two states that mattered to its author. `recused` was already a
# third state in `0012_board_member`, and the literal could not know that.
#
# Subtracting from `ALLOWED_VOTING` inverts the failure mode: a fourth standing state
# added to the enum is excluded from casting until someone deliberately admits it,
# rather than silently admitted until someone remembers to exclude it. The enum stays
# the single source of truth for what standing statuses exist.
_CANNOT_CAST = board_members.ALLOWED_VOTING - {board_members.VOTING}

# Meeting statuses where resolution creation/mutation is locked.
#
# Matches decisions.py rather than agenda.py, and for the same reason: a resolution
# is drafted and voted on *during* a live meeting, so `in_progress` must stay open.
# A finished meeting takes no new drafts, edits or votes; a draft it left can still be settled.
_LOCKED_MEETING_STATUSES = frozenset({"completed", "cancelled"})

_UNSET = object()


# ---------------------------------------------------------------------------
# Typed Domain Exceptions
# ---------------------------------------------------------------------------

class ResolutionError(Exception):
    """Base class for resolution-domain errors."""


class ResolutionNotFound(ResolutionError):
    """No resolution with that ID is visible in this workspace."""


class ResolutionLockedError(ResolutionError):
    """The resolution or its parent meeting is in a locked/terminal state."""


class StaleResolutionError(ResolutionError):
    """Optimistic-concurrency conflict: resolution was modified since it was read."""


class ResolutionValidationError(ResolutionError):
    """Requested change violates domain rules (e.g. empty body, invalid vote)."""


class DecisionNotFound(ResolutionError):
    """No decision with that ID is visible in this workspace.

    Deliberately raised for both "no such decision" and "that decision belongs to
    another workspace": the RLS-scoped read cannot see the latter, and reporting
    them differently would confirm the existence of another tenant's row.
    """


class BoardMemberNotFound(ResolutionError):
    """No board member with that ID is visible in this workspace, or they are inactive."""


# ---------------------------------------------------------------------------
# Read Models
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ResolutionVote:
    id: str
    resolution_id: str
    board_member_id: str
    vote: str
    created_at: datetime
    updated_at: datetime
    workspace_id: str


@dataclass(frozen=True)
class Resolution:
    id: str
    decision_id: str
    title: str
    body: str
    status: str
    signing_state: str
    version_no: int
    superseded_by_id: str | None
    adopted_at: datetime | None
    version: int
    created_at: datetime
    updated_at: datetime
    workspace_id: str
    votes: list[ResolutionVote]


@dataclass(frozen=True)
class VoteTally:
    """Counts by vote, plus whether the motion carried.

    `carried` is a simple majority of votes actually cast for or against, which is
    the only rule this system is entitled to apply: quorum and supermajority
    thresholds are governance policy that varies per board and per motion type, and
    the product has nowhere to record them yet. `carried` is therefore advisory —
    the authoritative outcome is `status`, which a human sets via `adopt_resolution`.
    """

    for_: int
    against: int
    abstain: int
    recused: int

    @property
    def counted(self) -> int:
        return self.for_ + self.against

    @property
    def carried(self) -> bool:
        return self.for_ > self.against


#: A resolution is readable exactly when its decision is (`0034`).
_READABLE = "decision_id IN (SELECT id FROM decision WHERE sensitivity <= %s)"


def _row_to_vote(row: dict) -> ResolutionVote:
    return ResolutionVote(
        id=str(row["id"]),
        resolution_id=str(row["resolution_id"]),
        board_member_id=str(row["board_member_id"]),
        vote=row["vote"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        workspace_id=str(row["workspace_id"]),
    )


def _row_to_resolution(row: dict, votes: list[ResolutionVote]) -> Resolution:
    return Resolution(
        id=str(row["id"]),
        decision_id=str(row["decision_id"]),
        title=row["title"],
        body=row["body"],
        status=row["status"],
        signing_state=row["signing_state"],
        version_no=row["version_no"],
        superseded_by_id=str(row["superseded_by_id"]) if row["superseded_by_id"] else None,
        adopted_at=row["adopted_at"],
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        workspace_id=str(row["workspace_id"]),
        votes=votes,
    )


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _assert_decision_stands(conn, decision_id_uuid: uuid.UUID) -> None:
    """A resolution cannot carry out a decision the board turned down or replaced.

    `FOR SHARE`, so the decision cannot be settled the other way before this commits.
    """
    row = conn.execute(
        "SELECT d.status, m.status AS meeting FROM decision d JOIN meeting m ON m.id = d.meeting_id"
        " WHERE d.id = %s FOR SHARE OF d", (decision_id_uuid,)
    ).fetchone()
    if row is None:
        raise DecisionNotFound(str(decision_id_uuid))
    if row["status"] in ("rejected", "superseded", "withdrawn"):
        raise ResolutionLockedError(f"The board's decision is {row['status']}, so no resolution can carry it out.")
    if row["meeting"] == "cancelled" and row["status"] != "approved":
        raise ResolutionLockedError("The meeting was cancelled before the board settled this decision, so nothing can carry it out.")


def _assert_meeting_mutable(conn, decision_id_uuid: uuid.UUID) -> None:
    """Verifies the resolution's grandparent meeting is not completed or cancelled.

    Joins through `decision`. Both reads are RLS-scoped, so a decision in another
    workspace is simply not found.
    """
    row = conn.execute(
        """
        SELECT m.status
          FROM decision d
          JOIN meeting m ON m.id = d.meeting_id
         WHERE d.id = %s
         FOR SHARE OF m
        """,
        (decision_id_uuid,),
    ).fetchone()
    if row is None:
        raise DecisionNotFound(str(decision_id_uuid))
    if row["status"] in _LOCKED_MEETING_STATUSES:
        raise ResolutionLockedError(
            f"cannot modify a resolution for a meeting in status {row['status']!r}"
        )


def _votes_statement(pick: str, params: tuple) -> tuple[str, tuple]:
    """The votes on the resolutions `pick` names."""
    return f"SELECT * FROM resolution_vote WHERE resolution_id {pick} ORDER BY created_at ASC", params


def _fetch_votes(conn, resolution_uuids: list[uuid.UUID]) -> dict[str, list[ResolutionVote]]:
    if not resolution_uuids:
        return {}
    return _votes_by_resolution(conn.execute(*_votes_statement("= ANY(%s)", (resolution_uuids,))).fetchall())


def _votes_by_resolution(rows) -> dict[str, list[ResolutionVote]]:
    out: dict[str, list[ResolutionVote]] = {}
    for r in rows:
        v = _row_to_vote(r)
        out.setdefault(v.resolution_id, []).append(v)
    return out


# ---------------------------------------------------------------------------
# Public Operations
# ---------------------------------------------------------------------------

def _audit_resolution(conn, row: dict, action: str, actor_principal_id, workspace_id, **extra) -> None:
    """Records one `resolution` event inside the caller's transaction (#168).

    Shaped after `packs._audit_pack` (P5 CP5A) and `minutes._audit_minutes`: same
    transaction as the mutation, called only after the write is confirmed, so a refusal
    — not found, stale version, immutable because adopted, or a parent meeting no longer
    mutable — has already raised and records nothing.

    **`body` is not in the payload, `body_chars` is.** A resolution's body is the formal
    motion text. `audit_event` is a different table with different read rules, and who
    may read the audit trail is undecided (D7, which ADR-016's disclosure argument also
    waits on), so copying the motion in would put it on a surface whose policy does not
    exist yet. `title` IS carried, matching `_audit_pack`: it is the handle a reader
    needs to know which motion an event is about, and resolutions carry no `sensitivity`
    column to withhold it by.

    `version_no` is the supersession lineage; `version` is the optimistic-concurrency
    counter and says how many times a row was written rather than anything about the
    board, so it is not recorded.
    """
    audit.record_audit_event(
        conn,
        aggregate_type="resolution",
        aggregate_id=row["id"],
        action=action,
        actor_principal_id=actor_principal_id,
        payload={
            "decision_id": str(row["decision_id"]),
            "title": row["title"],
            "status": row["status"],
            "version_no": row["version_no"],
            "body_chars": len(row["body"]),
            **extra,
        },
        workspace_id=workspace_id,
    )


def create_resolution(
    decision_id: str,
    title: str,
    body: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> Resolution:
    """Creates a draft resolution recording `decision_id`.

    `actor_principal_id` is optional for the same reason it is in `packs.py` and
    `minutes.py` — the existing call sites predate the audit write. The API layer always
    supplies it, and `test_resolutions_audit_static.py` is what holds that true rather
    than the signature.
    """
    if not title or not title.strip():
        raise ResolutionValidationError("title must not be empty")
    if not body or not body.strip():
        raise ResolutionValidationError("body must not be empty")

    dec_uuid = uuid.UUID(str(decision_id))

    with store.pg(workspace_id) as conn:
        # RLS-scoped existence check. The composite FK would also reject a
        # cross-workspace decision_id, but it would surface as a ForeignKeyViolation
        # rather than a domain error, and callers should not have to catch psycopg
        # exceptions to handle a missing parent.
        dec = conn.execute("SELECT id FROM decision WHERE id = %s AND sensitivity <= %s", (dec_uuid, clearance)).fetchone()
        if dec is None:
            raise DecisionNotFound(str(decision_id))

        _assert_decision_stands(conn, dec_uuid)
        _assert_meeting_mutable(conn, dec_uuid)

        row = conn.execute(
            """
            INSERT INTO resolution
                (decision_id, title, body, status, version_no, workspace_id)
            VALUES (%s, %s, %s, 'draft', 1, %s)
            RETURNING *
            """,
            (dec_uuid, title.strip(), body.strip(), workspace_id),
        ).fetchone()

        _audit_resolution(conn, row, "created", actor_principal_id, workspace_id)

    return _row_to_resolution(row, votes=[])


def get_resolution(
    resolution_id: str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> Resolution:
    """Fetches a single resolution with its votes. Raises ResolutionNotFound if invisible."""
    res_uuid = uuid.UUID(str(resolution_id))
    one = (f"SELECT * FROM resolution WHERE id = %s AND {_READABLE}", (res_uuid, clearance))
    found, votes = store.read(
        workspace_id,
        one,
        _votes_statement(f"IN (SELECT id FROM resolution WHERE id = %s AND {_READABLE})", one[1]),
    )
    row = found.fetchone()
    if row is None:
        raise ResolutionNotFound(str(resolution_id))
    return _row_to_resolution(row, votes=_votes_by_resolution(votes.fetchall()).get(str(res_uuid), []))


def list_resolutions(
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    decision_id: str | None = None,
    meeting_id: str | None = None,
    status: str | None = None,
) -> list[Resolution]:
    """Returns resolutions, newest first, optionally filtered by decision, its meeting, or status."""
    query = f"SELECT * FROM resolution WHERE {_READABLE}"
    params: list = [clearance]

    if decision_id is not None:
        query += " AND decision_id = %s"
        params.append(uuid.UUID(str(decision_id)))
    if meeting_id is not None:
        query += " AND decision_id IN (SELECT id FROM decision WHERE meeting_id = %s)"
        params.append(uuid.UUID(str(meeting_id)))

    # Whose votes to read, in the same trip. Only by what never changes on a resolution: one that
    # changed status between the two statements must not come back with no votes.
    theirs = (f"IN (SELECT id{query.removeprefix('SELECT *')})", tuple(params))

    if status is not None:
        if status not in RESOLUTION_STATUSES:
            raise ResolutionValidationError(f"unknown resolution status: {status!r}")
        query += " AND status = %s"
        params.append(status)

    query += " ORDER BY version_no DESC, created_at DESC"

    found, cast = store.read(workspace_id, (query, params), _votes_statement(*theirs))
    votes = _votes_by_resolution(cast.fetchall())
    return [_row_to_resolution(r, votes=votes.get(str(r["id"]), [])) for r in found.fetchall()]


def update_resolution(
    resolution_id: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    title=_UNSET,
    body=_UNSET,
    actor_principal_id: str | None = None,
) -> Resolution:
    """Updates the text of a `draft` resolution under optimistic concurrency."""
    if title is _UNSET and body is _UNSET:
        raise ResolutionValidationError("no fields to update")
    if title is not _UNSET and (not title or not title.strip()):
        raise ResolutionValidationError("title must not be empty")
    if body is not _UNSET and (not body or not body.strip()):
        raise ResolutionValidationError("body must not be empty")

    res_uuid = uuid.UUID(str(resolution_id))

    with store.pg(workspace_id) as conn:
        current = conn.execute(
            f"SELECT decision_id, status, version FROM resolution WHERE id = %s AND {_READABLE} FOR UPDATE",
            (res_uuid, clearance),
        ).fetchone()
        if current is None:
            raise ResolutionNotFound(str(resolution_id))

        if current["version"] != expected_version:
            raise StaleResolutionError(
                f"resolution {resolution_id}: expected version {expected_version}, "
                f"current {current['version']}"
            )

        if current["status"] != DRAFT:
            raise ResolutionLockedError(
                f"cannot update a resolution in status {current['status']!r}; "
                "adopted resolutions are immutable"
            )

        _assert_meeting_mutable(conn, current["decision_id"])

        sets, params = [], []
        if title is not _UNSET:
            sets.append("title = %s")
            params.append(title.strip())
        if body is not _UNSET:
            sets.append("body = %s")
            params.append(body.strip())

        params.extend([res_uuid, expected_version])
        row = conn.execute(
            f"""
            UPDATE resolution
               SET {', '.join(sets)}, version = version + 1, updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING *
            """,
            params,
        ).fetchone()

        if row is None:
            raise StaleResolutionError(f"resolution {resolution_id}: concurrent modification")

        # Derived from which fields the caller actually supplied, not from a literal:
        # `update_resolution` takes two optional fields and builds its SET clause the
        # same way, so a payload naming both when only one moved would be a fabricated
        # detail in an append-only trail.
        changed = [
            name for name, value in (("title", title), ("body", body)) if value is not _UNSET
        ]
        _audit_resolution(
            conn, row, "updated", actor_principal_id, workspace_id, changed_fields=changed,
        )

        votes = _fetch_votes(conn, [res_uuid]).get(str(res_uuid), [])

    return _row_to_resolution(row, votes=votes)


def record_vote(
    resolution_id: str,
    board_member_id: str,
    vote: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> ResolutionVote:
    """Records or changes a board member's vote on a `draft` resolution.

    Only `draft` resolutions accept votes. Once a resolution is adopted or rejected the
    voting record is frozen — it is the evidence for the outcome, so allowing it to
    change afterwards would let the record contradict the result it produced. This is
    the `record_stance` finding from the CP4 review, applied here from the start.
    """
    if vote not in ALLOWED_VOTES:
        raise ResolutionValidationError(f"unknown vote: {vote!r}")

    res_uuid = uuid.UUID(str(resolution_id))
    member_uuid = uuid.UUID(str(board_member_id))

    with store.pg(workspace_id) as conn:
        res = conn.execute(
            f"SELECT decision_id, status FROM resolution WHERE id = %s AND {_READABLE} FOR UPDATE",
            # FOR UPDATE, not FOR SHARE: this transaction bumps `resolution.version` below,
            # and two voters each holding a share lock deadlock on that upgrade (#249).
            (res_uuid, clearance),
        ).fetchone()
        if res is None:
            raise ResolutionNotFound(str(resolution_id))

        if res["status"] != DRAFT:
            raise ResolutionLockedError(
                f"cannot record a vote on a resolution in status {res['status']!r}; "
                "the voting record is frozen once the outcome is recorded"
            )

        _assert_meeting_mutable(conn, res["decision_id"])

        member = conn.execute(
            "SELECT full_name, voting, active FROM board_member WHERE id = %s", (member_uuid,)
        ).fetchone()
        if member is None or not member["active"]:
            # Inactive is conflated with absent on purpose: both mean "not eligible
            # to vote here", and distinguishing them tells a caller that a member
            # exists in a workspace whose directory they may not be reading.
            raise BoardMemberNotFound(str(board_member_id))

        board_members.assert_may_act_for(
            conn, member_id=member_uuid, actor_principal_id=actor_principal_id,
        )

        # Two standing states cannot cast a counted vote, for different reasons, and
        # `board_member.voting` is an enum rather than a boolean precisely so the
        # difference survives (`0012_board_member.py`). `non_voting` is an observer or
        # adviser who never had a vote; `recused` is a director who has one in principle
        # and stands down from a persistent conflict.
        #
        # `recused` was missing here, so a standing-recused director could cast `for` and
        # it landed in `_COUNTED_VOTES` — wrong data in the table and a wrong bar on
        # /resolutions, independent of any quorum policy (#139).
        #
        # Both may still record VOTE_RECUSED. That is not a formality: a resolution whose
        # record is silent about a director cannot distinguish "recused" from "absent",
        # and those are different facts in minutes.
        if member["voting"] in _CANNOT_CAST and vote != VOTE_RECUSED:
            raise ResolutionValidationError(
                f"{member['full_name']} {'is recused' if member['voting'] == 'recused' else 'has no vote on this board'},"
                " so only “Recused” can be recorded for them."
            )

        row = conn.execute(
            """
            INSERT INTO resolution_vote
                (resolution_id, board_member_id, vote, workspace_id)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (resolution_id, board_member_id) DO UPDATE
                SET vote = EXCLUDED.vote, updated_at = now()
            RETURNING *
            """,
            (res_uuid, member_uuid, vote, workspace_id),
        ).fetchone()

        # `created_at` is deliberately absent from the DO UPDATE list: it records
        # when this member first voted on this motion, which is audit history.
        conn.execute(
            "UPDATE resolution SET version = version + 1, updated_at = now() WHERE id = %s",
            (res_uuid,),
        )

        # `actor_principal_id` was absent here, so every vote event this module has
        # ever written is ANONYMOUS. `board_member_id` is the subject of the vote — whose
        # vote it is — not the authenticated caller who submitted it, and on a board
        # motion those are exactly the two facts an auditor needs to be able to separate:
        # a vote recorded on a member's behalf by someone else is a different event from
        # one they cast themselves, and the trail could not tell them apart.
        #
        # Unlike `cli.py`'s seeder — ruled exempt in #166 because a bootstrap path has no
        # authenticated actor — this runs behind `CurrentPrincipal`. There was always a
        # caller to name.
        audit.record_audit_event(
            conn,
            aggregate_type="resolution",
            aggregate_id=res_uuid,
            action="voted",
            actor_principal_id=actor_principal_id,
            payload={"board_member_id": str(member_uuid), "vote": vote},
            workspace_id=workspace_id,
        )

    return _row_to_vote(row)


def tally(resolution: Resolution) -> VoteTally:
    """Counts the votes on a resolution. Pure — takes a read model, touches no database."""
    counts = {v: 0 for v in ALLOWED_VOTES}
    for v in resolution.votes:
        counts[v.vote] += 1
    return VoteTally(
        for_=counts[VOTE_FOR],
        against=counts[VOTE_AGAINST],
        abstain=counts[VOTE_ABSTAIN],
        recused=counts[VOTE_RECUSED],
    )


def _settle_amended(conn, amendment: dict, actor_principal_id, workspace_id) -> None:
    """The resolution `amendment` was drafted for is replaced, or stays in force.

    Same rule as `decisions._settle_replaced`: the adopted text stands until the amended
    text is adopted, and a rejected amendment frees it for another.
    """
    if amendment["status"] == ADOPTED:
        change, action, key = "status = 'superseded'", "superseded", "new_resolution_id"
    else:
        change, action, key = "superseded_by_id = NULL", "updated", "refused_resolution_id"
    old = conn.execute(
        f"""
        UPDATE resolution SET {change}, version = version + 1, updated_at = now()
         WHERE superseded_by_id = %s AND status = 'adopted'
        RETURNING *
        """,
        (amendment["id"],),
    ).fetchone()
    if old is not None:
        _audit_resolution(
            conn, old, action, actor_principal_id, workspace_id,
            **{key: str(amendment["id"])}, new_version_no=amendment["version_no"],
        )


def transition_resolution(
    resolution_id: str,
    new_status: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> Resolution:
    """Moves a `draft` resolution to `adopted` or `rejected`.

    The outcome is set by a human, not derived from the tally. `VoteTally.carried` is
    advisory: quorum and supermajority rules vary per board and this system has nowhere
    to record them, so inferring the outcome from a simple majority would be asserting a
    governance rule the product was never told.

    Allowed after the meeting has ended, like `decisions.transition_decision_status`, or a
    draft it left behind could never be settled.
    """
    if new_status not in RESOLUTION_STATUSES:
        raise ResolutionValidationError(f"unknown resolution status: {new_status!r}")

    res_uuid = uuid.UUID(str(resolution_id))

    with store.pg(workspace_id) as conn:
        current = conn.execute(
            f"SELECT decision_id, status, version FROM resolution WHERE id = %s AND {_READABLE} FOR UPDATE",
            (res_uuid, clearance),
        ).fetchone()
        if current is None:
            raise ResolutionNotFound(str(resolution_id))

        if current["version"] != expected_version:
            raise StaleResolutionError(
                f"resolution {resolution_id}: expected version {expected_version}, "
                f"current {current['version']}"
            )

        allowed = _ALLOWED_TRANSITIONS[current["status"]]
        if new_status not in allowed:
            raise ResolutionLockedError(
                f"cannot move a resolution from {current['status']!r} to {new_status!r}"
            )
        if new_status == ADOPTED:
            _assert_decision_stands(conn, current["decision_id"])

        row = conn.execute(
            """
            UPDATE resolution
               SET status = %s,
                   adopted_at = CASE WHEN %s = 'adopted' THEN now() ELSE adopted_at END,
                   version = version + 1,
                   updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING *
            """,
            (new_status, new_status, res_uuid, expected_version),
        ).fetchone()

        if row is None:
            raise StaleResolutionError(f"resolution {resolution_id}: concurrent modification")

        # The most governance-critical mutation on this aggregate and the one that was
        # unaudited: this is how a motion becomes adopted or rejected. `from_status` is
        # carried because the resulting status alone cannot answer "what did it move
        # from?", and an adoption out of `draft` is a different act from one out of
        # `voting`.
        _audit_resolution(
            conn, row, "status_changed", actor_principal_id, workspace_id,
            from_status=current["status"],
        )
        _settle_amended(conn, row, actor_principal_id, workspace_id)

        votes = _fetch_votes(conn, [res_uuid]).get(str(res_uuid), [])

    return _row_to_resolution(row, votes=votes)


def supersede_resolution(
    old_resolution_id: str,
    new_title: str,
    new_body: str,
    *,
    expected_version: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    decision_id: str | None = None,
    actor_principal_id: str | None = None,
) -> tuple[Resolution, Resolution]:
    """Amends an adopted resolution by drafting a new version.

    The adopted text stays in force until the draft is adopted (`_settle_amended`).
    `decision_id` is the decision the draft gives effect to, by default the old one's; its
    meeting must still be open, so the draft can be voted on.

    Returns `(new, old)`. Votes are NOT copied: they were cast on the old text, and
    carrying them forward would attribute to a director a vote on wording they never
    saw. The new version starts unvoted.
    """
    if not new_title or not new_title.strip():
        raise ResolutionValidationError("new_title must not be empty")
    if not new_body or not new_body.strip():
        raise ResolutionValidationError("new_body must not be empty")

    old_uuid = uuid.UUID(str(old_resolution_id))

    with store.pg(workspace_id) as conn:
        old = conn.execute(
            f"""
            SELECT decision_id, status, version, version_no, superseded_by_id
              FROM resolution WHERE id = %s AND {_READABLE} FOR UPDATE
            """,
            (old_uuid, clearance),
        ).fetchone()
        if old is None:
            raise ResolutionNotFound(str(old_resolution_id))

        if old["version"] != expected_version:
            raise StaleResolutionError(
                f"resolution {old_resolution_id}: expected version {expected_version}, "
                f"current {old['version']}"
            )

        if old["status"] != ADOPTED:
            raise ResolutionValidationError(
                f"only ADOPTED resolutions can be superseded; current status is {old['status']!r}"
            )

        if old["superseded_by_id"] is not None:
            raise ResolutionLockedError(
                "an amendment of this resolution is already drafted; settle that one first"
            )

        decision_uuid = uuid.UUID(str(decision_id)) if decision_id else old["decision_id"]
        if decision_uuid != old["decision_id"]:
            # A resolution is read at its decision's level. Moving it to another level would
            # show it, or its id on the old one, to people who may not read it.
            levels = conn.execute(
                "SELECT id, sensitivity FROM decision WHERE id = ANY(%s) AND sensitivity <= %s",
                ([decision_uuid, old["decision_id"]], clearance),
            ).fetchall()
            if decision_uuid not in {d["id"] for d in levels}:
                raise DecisionNotFound(str(decision_id))
            if len({d["sensitivity"] for d in levels}) != 1:
                raise ResolutionValidationError(
                    "the new decision must have the same sensitivity as the old one"
                )
        _assert_decision_stands(conn, decision_uuid)
        _assert_meeting_mutable(conn, decision_uuid)

        new_row = conn.execute(
            """
            INSERT INTO resolution
                (decision_id, title, body, status, version_no, workspace_id)
            VALUES (%s, %s, %s, 'draft', %s, %s)
            RETURNING *
            """,
            (
                decision_uuid,
                new_title.strip(),
                new_body.strip(),
                old["version_no"] + 1,
                workspace_id,
            ),
        ).fetchone()

        updated_old = conn.execute(
            """
            UPDATE resolution
               SET superseded_by_id = %s,
                   version = version + 1,
                   updated_at = now()
             WHERE id = %s AND version = %s
            RETURNING *
            """,
            (new_row["id"], old_uuid, expected_version),
        ).fetchone()

        if updated_old is None:
            raise StaleResolutionError(
                f"resolution {old_resolution_id}: concurrent modification"
            )

        # One event, on the OLD id — the same choice `documents.supersede_document` and
        # `minutes.supersede_minutes` make, so "what replaced this?" is answerable from
        # the superseded record without joining forward to a row that may itself have
        # been superseded. A second `created` on the replacement would make an auditor
        # filtering `action = 'created'` read corrections and original motions as the
        # same kind of act.
        _audit_resolution(
            conn, updated_old, "updated", actor_principal_id, workspace_id,
            proposed_resolution_id=str(new_row["id"]),
            new_version_no=new_row["version_no"],
            new_body_chars=len(new_row["body"]),
        )

        old_votes = _fetch_votes(conn, [old_uuid]).get(str(old_uuid), [])

    return (
        _row_to_resolution(new_row, votes=[]),
        _row_to_resolution(updated_old, votes=old_votes),
    )


# ---------------------------------------------------------------------------
# Commitment Bridge (Issue #93, Meridian P3 CP-F/G/H)
# ---------------------------------------------------------------------------

def bridge_resolution_to_commitment(
    resolution_id: str,
    owner_board_member_id: str,
    *,
    due_date: date | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int = 0,
    actor_principal_id: str | None = None,
) -> Any:
    """Converts an ADOPTED resolution into an actionable Commitment linked to it.

    One transaction, with the resolution row locked: the commitment carries
    `resolution_id` as its provenance, a second bridge of the same resolution is
    refused rather than duplicated, and the audit row commits with the insert (#249).
    """
    from meridian import commitments

    res_uuid = uuid.UUID(str(resolution_id))
    with store.pg(workspace_id) as conn:
        res = conn.execute(
            f"SELECT decision_id, title, status FROM resolution WHERE id = %s AND {_READABLE} FOR UPDATE",
            (res_uuid, clearance),
        ).fetchone()
        if res is None:
            raise ResolutionNotFound(str(resolution_id))
        if res["status"] != ADOPTED:
            raise ResolutionValidationError(
                f"only ADOPTED resolutions can be converted into commitments; current status is {res['status']!r}"
            )
        if conn.execute(
            "SELECT 1 FROM commitment WHERE resolution_id = %s", (res_uuid,)
        ).fetchone():
            raise ResolutionLockedError(
                f"resolution {resolution_id} has already been converted into a commitment"
            )

        commitment = commitments.insert_commitment(
            conn,
            str(res["decision_id"]),
            res["title"],
            owner_board_member_id,
            workspace_id=workspace_id,
            clearance=clearance,
            resolution_id=str(res_uuid),
            due_date=due_date,
            # One `created` event for the commitment, in this transaction, naming the
            # caller; `resolution_id` is already in its payload (#168, #249).
            actor_principal_id=actor_principal_id,
            audit_extra={"detail": "resolution_bridged_to_commitment"},
        )

    return commitment

