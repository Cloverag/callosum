"""Meeting Preparation & Readiness domain (Meridian P3, CP-B/E).

Owns meeting readiness evaluation, source-backed agenda item suggestions, and
permissioned pre-read publication.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import agenda, audit, commitments, meetings, packs


class MeetingPrepError(ValueError):
    """Base exception for meeting preparation operations."""


def _overdue_commitments(workspace_id: str, clearance: int) -> list[commitments.Commitment]:
    """Overdue by `Commitment.is_overdue`, the domain's one definition (#238).

    `today` is the UTC date, which is what the `due_date < NOW()` this replaced compared
    against on the server. Soonest due first, as `list_commitments` returns them.
    """
    today = datetime.now(timezone.utc).date()
    return [
        c for c in commitments.list_commitments(workspace_id=workspace_id, open_only=True, clearance=clearance)
        if c.is_overdue(today=today)
    ]


def get_meeting_readiness(
    meeting_id: uuid.UUID | str, *, workspace_id: str = DEFAULT_WORKSPACE_ID
) -> dict[str, Any]:
    """Computes verifiable meeting readiness metrics for a given meeting."""
    m_uuid = uuid.UUID(str(meeting_id))
    meeting = meetings.get_meeting(str(m_uuid), workspace_id=workspace_id)

    with store.pg(workspace_id) as conn:
        # Count agenda items
        agenda_row = conn.execute(
            "SELECT COUNT(*) AS n FROM agenda_item WHERE meeting_id = %s",
            (m_uuid,),
        ).fetchone()
        agenda_count = int(agenda_row["n"]) if agenda_row else 0

        # Check published board pack
        pack_row = conn.execute(
            """
            SELECT id, version_no, status, published_at
              FROM board_pack
             WHERE meeting_id = %s AND status = 'published'
             ORDER BY version_no DESC
             LIMIT 1
            """,
            (m_uuid,),
        ).fetchone()

        # Count open/proposed decisions
        dec_row = conn.execute(
            """
            SELECT COUNT(*) AS n
              FROM decision
             WHERE workspace_id = %s AND status IN ('proposed', 'open')
            """,
            (workspace_id,),
        ).fetchone()
        open_decisions_count = int(dec_row["n"]) if dec_row else 0

        # Every active board member in the WORKSPACE, not attendees of this meeting:
        # attendance is not modelled (P5-E, #226), so the field is named for what it counts.
        member_row = conn.execute(
            "SELECT COUNT(*) AS n FROM board_member WHERE workspace_id = %s AND active = TRUE",
            (workspace_id,),
        ).fetchone()
        active_board_member_count = int(member_row["n"]) if member_row else 0

    # A total for the whole board, like the counts above: it discloses a number and no record.
    overdue_commitments_count = len(_overdue_commitments(workspace_id, clearance=4))

    return {
        "meeting_id": str(meeting.id),
        "meeting_title": meeting.title,
        "status": meeting.status,
        "scheduled_start": meeting.scheduled_start.isoformat() if meeting.scheduled_start else None,
        "agenda_count": agenda_count,
        "has_published_pack": pack_row is not None,
        "pack_version": pack_row["version_no"] if pack_row else None,
        "open_decisions_count": open_decisions_count,
        "overdue_commitments_count": overdue_commitments_count,
        "active_board_member_count": active_board_member_count,
    }


def get_agenda_suggestions(
    meeting_id: uuid.UUID | str, *, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int = 0
) -> list[dict[str, Any]]:
    """Derives source-backed agenda item suggestions from unresolved state.

    Leaves out what this meeting's agenda already links to, by source id and never by
    title: two commitments can share a title, and an item can be renamed (#110). Filtered
    before the limit, so items already added do not use up the five places.
    """
    m_uuid = uuid.UUID(str(meeting_id))
    # Ensure meeting exists in workspace
    _ = meetings.get_meeting(str(m_uuid), workspace_id=workspace_id)

    suggestions: list[dict[str, Any]] = []

    with store.pg(workspace_id) as conn:
        # 1. Overdue Commitments, by the same definition readiness counts (#238). Owner
        # names come from `board_member` on this RLS-scoped connection, so an id cannot
        # resolve across a workspace boundary.
        on_agenda = {
            str(r["source_commitment_id"])
            for r in conn.execute(
                "SELECT source_commitment_id FROM agenda_item"
                " WHERE meeting_id = %s AND source_commitment_id IS NOT NULL",
                (m_uuid,),
            ).fetchall()
        }
        overdue = [c for c in _overdue_commitments(workspace_id, clearance) if c.id not in on_agenda][:5]
        owner_names = {
            str(r["id"]): r["full_name"]
            for r in conn.execute(
                "SELECT id, full_name FROM board_member WHERE id = ANY(%s)",
                ([uuid.UUID(c.owner_board_member_id) for c in overdue],),
            ).fetchall()
        }

        for c in overdue:
            suggestions.append(
                {
                    "title": f"Review Overdue Commitment: {c.title}",
                    "reason": f"Overdue commitment assigned to {owner_names.get(c.owner_board_member_id) or 'unassigned'}",
                    "source": {"kind": "commitment", "id": c.id, "label": c.title},
                    "suggested_duration_minutes": 10,
                }
            )

        # 2. Open/Proposed Decisions
        # `decision` has no `category` column and never has — the table is
        # (id, meeting_id, agenda_item_id, title, rationale, status, superseded_by_id,
        # version, created_at, updated_at, workspace_id). `status` is the real
        # discriminator and is what the reason now names.
        #
        # Substituting a real field rather than inventing a category: §2 forbids
        # rendering a value that has no source, and a category nobody records is
        # exactly that.
        decisions = conn.execute(
            """
            SELECT id, title, status
              FROM decision d
             WHERE workspace_id = %s AND sensitivity <= %s AND status IN ('proposed', 'open')
               AND NOT EXISTS (
                   SELECT 1 FROM agenda_item a
                    WHERE a.meeting_id = %s AND a.source_decision_id = d.id)
             ORDER BY created_at ASC
             LIMIT 5
            """,
            (workspace_id, clearance, m_uuid),
        ).fetchall()

        for d in decisions:
            suggestions.append(
                {
                    "title": f"Decision: {d['title']}",
                    "reason": f"Unresolved decision ({d['status']}) requiring board alignment",
                    "source": {"kind": "decision", "id": str(d["id"]), "label": d["title"]},
                    "suggested_duration_minutes": 15,
                }
            )

    return suggestions


def publish_preread(
    meeting_id: uuid.UUID | str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    actor_id: str | None = None,
) -> dict[str, Any]:
    """Publishes the latest board pack for pre-read distribution and logs an audit event.

    Publishing an already-published pack is a no-op that records nothing.
    """
    m_uuid = uuid.UUID(str(meeting_id))
    meeting = meetings.get_meeting(str(m_uuid), workspace_id=workspace_id)

    with store.pg(workspace_id) as conn:
        pack_row = conn.execute(
            """
            SELECT id, version_no, status
              FROM board_pack
             WHERE meeting_id = %s
             ORDER BY version_no DESC, created_at DESC
             LIMIT 1
             FOR UPDATE
            """,
            (m_uuid,),
        ).fetchone()

        if not pack_row:
            raise MeetingPrepError(f"No board pack exists for meeting {meeting_id}")

        pack_id = pack_row["id"]

        # Already published: nothing happens, so nothing is recorded (`rules.md` §2, the
        # trail records only events that happened). This is a no-op rather than a refusal
        # because the response is true as it stands — the pack IS published at this
        # version — and a client retrying after a dropped response should get that
        # answer, not an error for an operation that had already succeeded. The row lock
        # above makes two concurrent calls serialise, so exactly one sees `draft`.
        if pack_row["status"] != "draft":
            return {
                "meeting_id": str(m_uuid),
                "pack_id": str(pack_id),
                "version_no": pack_row["version_no"],
                "status": pack_row["status"],
            }

        # The same guard `packs.publish_pack` applies: a pack for a meeting that has
        # already happened (or was cancelled) is locked, pre-read or not (#249 finding 16).
        packs._assert_meeting_pre_meeting(conn, m_uuid)

        conn.execute(
            """
            UPDATE board_pack
               SET status = 'published', published_at = NOW(),
                   version = version + 1, updated_at = NOW()
             WHERE id = %s
            """,
            (pack_id,),
        )

        # Record audit event
        audit.record_audit_event(
            conn,
            aggregate_type="board_pack",
            aggregate_id=pack_id,
            action="published",
            actor_principal_id=actor_id,
            payload={"meeting_id": str(m_uuid), "version_no": pack_row["version_no"]},
            workspace_id=workspace_id,
        )

    return {
        "meeting_id": str(m_uuid),
        "pack_id": str(pack_id),
        "version_no": pack_row["version_no"],
        "status": "published",
    }


# ---------------------------------------------------------------------------
# Pack review (P5-C): stale material, missing material, open commitments
# ---------------------------------------------------------------------------
# Definitions are the ones proposed and reviewed on #226. The review only reports a gap
# between two things the system already holds; it never infers what a board "should"
# have. Each list and its withheld count come from ONE statement (#240: `store.pg` runs
# at READ COMMITTED, so two statements could pair a list and a count from different
# snapshots), and nothing about a document above the caller's clearance crosses from
# the database except a count (ADR-018: this view claims "you can proceed", so it counts).


@dataclass(frozen=True)
class StaleItem:
    """A pack item whose document has a successor this caller can read."""

    item_id: str
    document_id: str
    title: str
    revision: int
    successor_id: str
    successor_title: str
    successor_revision: int


@dataclass(frozen=True)
class MissingDocument:
    """A document assigned to the meeting that is not in its latest pack."""

    document_id: str
    title: str


@dataclass(frozen=True)
class UnlinkedAgendaItem:
    """An agenda item with no pack item, that this caller can read, linked to it."""

    agenda_item_id: str
    title: str
    position: int


@dataclass(frozen=True)
class OpenCommitment:
    id: str
    title: str
    status: str
    owner_name: str | None
    due_date: date | None
    overdue: bool


@dataclass(frozen=True)
class PackReview:
    meeting_id: str
    #: The latest pack by `version_no`, draft or published. `None` means "no pack yet",
    #: and then every pack-derived list below is empty rather than computed.
    pack_id: str | None
    pack_version_no: int | None
    pack_status: str | None
    stale: list[StaleItem]
    #: Visible pack items whose successor is above the caller's clearance. A count only.
    stale_withheld: int
    assigned_not_in_pack: list[MissingDocument]
    #: Assigned documents above the caller's clearance, ALL of them, the same count the
    #: material list shows (#226). Deliberately not narrowed to "not in the pack": that
    #: would tell a low-clearance reader whether a hidden document is in the pack.
    assigned_withheld: int
    #: A prompt, not a verdict: some items ("Any other business") need no document. An
    #: item whose only linked document is hidden shows here too, which over-reports for
    #: that caller rather than revealing the hidden link by a flag disappearing.
    agenda_without_document: list[UnlinkedAgendaItem]
    #: Workspace-wide outstanding work (`open`, `in_progress`, `blocked`). Those
    #: above the caller's clearance are only counted.
    open_commitments: list[OpenCommitment]
    open_commitments_withheld: int


def pack_review(
    meeting_id: uuid.UUID | str,
    *,
    clearance: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> PackReview:
    """What stands between this meeting's latest pack and a complete pre-read."""
    m_uuid = uuid.UUID(str(meeting_id))
    meetings.get_meeting(str(m_uuid), workspace_id=workspace_id)  # 404 if not here

    stale: list[StaleItem] = []
    stale_withheld = 0
    missing: list[MissingDocument] = []
    missing_withheld = 0
    unlinked: list[UnlinkedAgendaItem] = []
    # All of it in one read, split here, so the list and the count describe the same moment.
    all_open = commitments.list_commitments(workspace_id=workspace_id, open_only=True, clearance=4)
    open_work = [c for c in all_open if c.sensitivity <= clearance]

    with store.pg(workspace_id) as conn:
        pack = conn.execute(
            """
            SELECT id, version_no, status
              FROM board_pack
             WHERE meeting_id = %s
             ORDER BY version_no DESC, created_at DESC
             LIMIT 1
            """,
            (m_uuid,),
        ).fetchone()

        if pack is not None:
            # Successor columns are nulled in SQL when the successor is above clearance,
            # so a hidden revision's id and title never reach this process.
            for r in conn.execute(
                """
                SELECT bpi.id AS item_id, d.id AS document_id, d.title, d.revision,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.id END AS successor_id,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.title END AS successor_title,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.revision END AS successor_revision
                  FROM board_pack_item bpi
                  JOIN document d ON d.id = bpi.document_id AND d.workspace_id = bpi.workspace_id
                  JOIN document s ON s.id = d.superseded_by_id AND s.workspace_id = d.workspace_id
                 WHERE bpi.board_pack_id = %(pack)s AND d.sensitivity <= %(c)s
                 ORDER BY bpi.position
                """,
                {"c": clearance, "pack": pack["id"]},
            ).fetchall():
                if r["successor_id"] is None:
                    stale_withheld += 1
                    continue
                stale.append(
                    StaleItem(
                        item_id=str(r["item_id"]),
                        document_id=str(r["document_id"]),
                        title=r["title"],
                        revision=r["revision"],
                        successor_id=str(r["successor_id"]),
                        successor_title=r["successor_title"],
                        successor_revision=r["successor_revision"],
                    )
                )

            # `covered`: the pack's documents plus every revision they replaced. Superseding
            # leaves the old revision assigned to the meeting, so without this the review
            # would ask for the outdated one back. It starts only from items the caller can
            # read: a vanished row must not reveal that a hidden successor is in the pack.
            for r in conn.execute(
                """
                WITH RECURSIVE covered AS (
                    SELECT p.id
                      FROM board_pack_item bpi
                      JOIN document p ON p.id = bpi.document_id AND p.workspace_id = bpi.workspace_id
                     WHERE bpi.board_pack_id = %(pack)s AND p.sensitivity <= %(c)s
                    UNION
                    SELECT o.id FROM document o JOIN covered ON o.superseded_by_id = covered.id
                )
                SELECT CASE WHEN d.sensitivity <= %(c)s THEN d.id END AS document_id,
                       CASE WHEN d.sensitivity <= %(c)s THEN d.title END AS title,
                       CASE WHEN d.sensitivity <= %(c)s
                            THEN d.id IN (SELECT id FROM covered) END AS in_pack
                  FROM meeting_document md
                  JOIN document d ON d.id = md.document_id AND d.workspace_id = md.workspace_id
                 WHERE md.meeting_id = %(m)s
                 ORDER BY md.assigned_at, d.id
                """,
                {"c": clearance, "m": m_uuid, "pack": pack["id"]},
            ).fetchall():
                if r["document_id"] is None:
                    missing_withheld += 1
                elif not r["in_pack"]:
                    missing.append(MissingDocument(document_id=str(r["document_id"]), title=r["title"]))

            unlinked = [
                UnlinkedAgendaItem(agenda_item_id=str(r["id"]), title=agenda._readable(r, clearance)["title"], position=r["position"])
                for r in conn.execute(
                    agenda._ITEM_SELECT + """
                     WHERE a.meeting_id = %(m)s
                       AND NOT EXISTS (
                           SELECT 1 FROM board_pack_item bpi
                             JOIN document d ON d.id = bpi.document_id
                            WHERE bpi.board_pack_id = %(pack)s
                              AND bpi.agenda_item_id = a.id
                              AND d.sensitivity <= %(c)s)
                     ORDER BY a.position
                    """,
                    {"c": clearance, "m": m_uuid, "pack": pack["id"]},
                ).fetchall()
            ]

        owner_names = {
            str(r["id"]): r["full_name"]
            for r in conn.execute(
                "SELECT id, full_name FROM board_member WHERE id = ANY(%s)",
                ([uuid.UUID(c.owner_board_member_id) for c in open_work],),
            ).fetchall()
        }

    today = datetime.now(timezone.utc).date()
    return PackReview(
        meeting_id=str(m_uuid),
        pack_id=str(pack["id"]) if pack else None,
        pack_version_no=pack["version_no"] if pack else None,
        pack_status=pack["status"] if pack else None,
        stale=stale,
        stale_withheld=stale_withheld,
        assigned_not_in_pack=missing,
        assigned_withheld=missing_withheld,
        agenda_without_document=unlinked,
        open_commitments=[
            OpenCommitment(
                id=c.id,
                title=c.title,
                status=c.status,
                owner_name=owner_names.get(c.owner_board_member_id),
                due_date=c.due_date,
                overdue=c.is_overdue(today=today),
            )
            for c in open_work
        ],
        open_commitments_withheld=len(all_open) - len(open_work),
    )
