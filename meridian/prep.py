"""Pack review: what stands between a meeting's latest pack and a complete pre-read (P5-C).

`/prepare` computes the rest of its screen, readiness counts and agenda ideas, in
`frontend/src/lib/prep.ts` from the lists it already loads. A pack is published by
`packs.publish_pack` alone.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import agenda, meetings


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
    today: date | None = None,
) -> PackReview:
    """What stands between this meeting's latest pack and a complete pre-read.

    `today` is the reader's calendar day: UTC's is already tomorrow on an American evening.
    """
    m_uuid = uuid.UUID(str(meeting_id))
    # Open commitments without their update trails: `commitments.list_commitments` would read
    # every update of every commitment, and this page shows none.
    meeting, latest, work = store.read(
        workspace_id,
        ("SELECT 1 FROM meeting WHERE id = %s", (m_uuid,)),
        ("""
            SELECT id, version_no, status
              FROM board_pack
             WHERE meeting_id = %s
             ORDER BY version_no DESC, created_at DESC
             LIMIT 1
        """, (m_uuid,)),
        ("""
            SELECT c.id, c.title, c.status, c.due_date, c.sensitivity, b.full_name AS owner_name
              FROM commitment c
              LEFT JOIN board_member b ON b.id = c.owner_board_member_id
             WHERE c.sensitivity <= 4 AND c.status IN ('open', 'in_progress', 'blocked')
             ORDER BY c.due_date ASC NULLS LAST, c.created_at DESC
        """, ()),
    )
    if meeting.fetchone() is None:
        raise meetings.MeetingNotFound(str(m_uuid))
    pack = latest.fetchone()
    # All of it in one statement, split here, so the list and the count describe the same moment.
    all_open = work.fetchall()
    open_work = [c for c in all_open if c["sensitivity"] <= clearance]

    stale: list[StaleItem] = []
    stale_withheld = 0
    missing: list[MissingDocument] = []
    missing_withheld = 0
    unlinked: list[UnlinkedAgendaItem] = []

    if pack is not None:
        outdated, assigned, without = store.read(
            workspace_id,
            # Successor columns are nulled in SQL when the successor is above clearance,
            # so a hidden revision's id and title never reach this process.
            ("""
                SELECT bpi.id AS item_id, d.id AS document_id, d.title, d.revision,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.id END AS successor_id,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.title END AS successor_title,
                       CASE WHEN s.sensitivity <= %(c)s THEN s.revision END AS successor_revision
                  FROM board_pack_item bpi
                  JOIN document d ON d.id = bpi.document_id AND d.workspace_id = bpi.workspace_id
                  JOIN document s ON s.id = d.superseded_by_id AND s.workspace_id = d.workspace_id
                 WHERE bpi.board_pack_id = %(pack)s AND d.sensitivity <= %(c)s
                 ORDER BY bpi.position
            """, {"c": clearance, "pack": pack["id"]}),
            # `covered`: the pack's documents plus every revision they replaced. Superseding
            # leaves the old revision assigned to the meeting, so without this the review
            # would ask for the outdated one back. It starts only from items the caller can
            # read: a vanished row must not reveal that a hidden successor is in the pack.
            ("""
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
            """, {"c": clearance, "m": m_uuid, "pack": pack["id"]}),
            (agenda._ITEM_SELECT + """
                     WHERE a.meeting_id = %(m)s
                       AND NOT EXISTS (
                           SELECT 1 FROM board_pack_item bpi
                             JOIN document d ON d.id = bpi.document_id
                            WHERE bpi.board_pack_id = %(pack)s
                              AND bpi.agenda_item_id = a.id
                              AND d.sensitivity <= %(c)s)
                     ORDER BY a.position
            """, {"c": clearance, "m": m_uuid, "pack": pack["id"]}),
        )
        for r in outdated.fetchall():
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
        for r in assigned.fetchall():
            if r["document_id"] is None:
                missing_withheld += 1
            elif not r["in_pack"]:
                missing.append(MissingDocument(document_id=str(r["document_id"]), title=r["title"]))
        unlinked = [
            UnlinkedAgendaItem(agenda_item_id=str(r["id"]), title=agenda._readable(r, clearance)["title"], position=r["position"])
            for r in without.fetchall()
        ]

    today = today or datetime.now(timezone.utc).date()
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
                id=str(c["id"]),
                title=c["title"],
                status=c["status"],
                owner_name=c["owner_name"],
                due_date=c["due_date"],
                overdue=c["due_date"] is not None and c["due_date"] < today,
            )
            for c in open_work
        ],
        open_commitments_withheld=len(all_open) - len(open_work),
    )
