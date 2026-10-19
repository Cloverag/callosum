"""Pre-meeting pack review (Meridian P5, CP5C).

One read-only view over a meeting's latest board pack that reports gaps between things
the system already holds. It never infers what a board "should" have and never suggests
a document: every row below is a comparison of two recorded facts.

  1. Stale material      a pack item whose document has a successor the caller can read.
  2a. Assigned, unpacked a document assigned to the meeting with no item in the pack.
  2b. Unlinked agenda    an agenda item with no pack item the caller can read linked to it.
  3. Unresolved work     commitments that are open, in progress or blocked.

Definitions are the ones approved on #226 (CP5C). Nothing here writes, audits or
migrates anything.

---------------------------------------------------------------------------
WITHHELD DISCIPLINE, PER LIST (ADR-018)
---------------------------------------------------------------------------
`LIST_DISCIPLINE` declares it, and `tests/test_pack_review_discipline.py` checks the declaration
against the dataclass. The review claims to say whether a director can proceed, so the
lists that depend on documents the caller may not read disclose a **count**:

  stale_items              count   `stale_withheld`: pack items whose successor is above
                                   the caller's clearance. The item itself is readable.
  unpacked_assigned        count   `unpacked_assigned_withheld`: assigned documents above
                                   clearance with no item in the pack.
  unlinked_agenda_items    erase   Computed over pack items the caller can read, so an item
                                   whose only linked document is hidden shows as unlinked.
                                   A flag that disappeared when a hidden item was linked
                                   would itself reveal that item, so it over-reports
                                   instead and offers no count.
  unresolved_commitments   none    `commitment` carries no sensitivity, so nothing is
                                   withheld. The same rows are already served by
                                   `/agenda-suggestions`.

A withheld document never yields a title, id, date or position, in any list.

Scope notes:
  - "Latest pack" is the highest `version_no`, draft or published. No pack means
    `pack is None` and every pack-relative list is empty; commitments do not depend on a
    pack and are still returned.
  - A successor is the **direct** successor. If A is superseded by a readable B that is
    itself superseded by a hidden C, A reports B and C is not counted.
  - Commitments are workspace-wide: they link to a decision, not a meeting, and a
    commitment due before the next meeting is what that meeting reviews. The source is
    the `decision_id` only; the resolution is not inferred (#237).
  - The readiness `overdue_commitments_count` in `prep.py` is a different number: it
    counts `status = 'open'` only. It is deliberately left as it is.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from callosum import store
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import board_members, commitments
from meridian.meetings import MeetingNotFound

#: Each list on `PackReview`, and the ADR-018 rule it follows. Read by the test that fails
#: when a list is added without a decision.
LIST_DISCIPLINE: dict[str, str] = {
    "stale_items": "count:stale_withheld",
    "unpacked_assigned": "count:unpacked_assigned_withheld",
    "unlinked_agenda_items": "erase",
    "unresolved_commitments": "none",
}


@dataclass(frozen=True)
class PackRef:
    id: str
    title: str
    status: str
    version_no: int


@dataclass(frozen=True)
class StaleItem:
    """A readable pack item whose document has a readable successor."""

    pack_item_id: str
    document_id: str
    title: str
    revision: int
    successor_id: str
    successor_title: str
    successor_revision: int


@dataclass(frozen=True)
class UnpackedDocument:
    """A readable document assigned to the meeting that is not in the latest pack."""

    id: str
    title: str
    doc_type: str
    revision: int


@dataclass(frozen=True)
class UnlinkedAgendaItem:
    """An agenda item with no readable pack item linked. A prompt, not a verdict."""

    id: str
    title: str
    position: int


@dataclass(frozen=True)
class UnresolvedCommitment:
    id: str
    title: str
    decision_id: str
    owner_name: str | None
    due_date: date | None
    status: str
    overdue: bool


@dataclass(frozen=True)
class PackReview:
    meeting_id: str
    #: None when the meeting has no pack yet.
    pack: PackRef | None
    stale_items: list[StaleItem]
    #: Readable pack items whose direct successor the caller may not read. A count only.
    stale_withheld: int
    unpacked_assigned: list[UnpackedDocument]
    #: Assigned documents above the caller's clearance with no item in the pack. A count only.
    unpacked_assigned_withheld: int
    unlinked_agenda_items: list[UnlinkedAgendaItem]
    unresolved_commitments: list[UnresolvedCommitment]


def _unresolved_commitments(workspace_id: str, today: date) -> list[UnresolvedCommitment]:
    """Open work, read through the commitments domain rather than its table."""
    names = {m.id: m.full_name for m in board_members.list_members(workspace_id=workspace_id, active=None)}
    return [
        UnresolvedCommitment(
            id=c.id,
            title=c.title,
            decision_id=c.decision_id,
            owner_name=names.get(c.owner_board_member_id),
            due_date=c.due_date,
            status=c.status,
            overdue=c.is_overdue(today=today),
        )
        for c in commitments.list_commitments(workspace_id=workspace_id, open_only=True)
    ]


def pack_review(
    meeting_id: uuid.UUID | str,
    *,
    clearance: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    today: date | None = None,
) -> PackReview:
    """The review for one meeting, as one caller may see it.

    Every document read carries `sensitivity <= clearance` in its WHERE clause, and the
    withheld counts are aggregated in the database so no restricted row crosses the wire
    (`packs._fetch_items_for_packs` and `meetings.meeting_material` do the same).
    `today` is injectable so the overdue flag is reproducible; it defaults to the **UTC**
    date, not the workspace's timezone, so a commitment due "today" flips to overdue at
    00:00 UTC whatever the board's local day is.

    The reads below are separate statements on one connection and are not one snapshot:
    a pack edited between two of them can make a list and its withheld count disagree
    within a single response. Each is individually consistent with the caller's clearance.
    """
    ws_uuid = uuid.UUID(str(workspace_id))
    meeting_uuid = uuid.UUID(str(meeting_id))
    today = today or datetime.now(UTC).date()

    with store.pg(str(ws_uuid)) as conn:
        if conn.execute("SELECT 1 FROM meeting WHERE id = %s", (meeting_uuid,)).fetchone() is None:
            raise MeetingNotFound(str(meeting_id))

        pack_row = conn.execute(
            """
            SELECT id, title, status, version_no
              FROM board_pack
             WHERE meeting_id = %s
             ORDER BY version_no DESC, created_at DESC
             LIMIT 1
            """,
            (meeting_uuid,),
        ).fetchone()

        stale: list[StaleItem] = []
        stale_withheld = 0
        unpacked: list[UnpackedDocument] = []
        unpacked_withheld = 0
        unlinked: list[UnlinkedAgendaItem] = []

        if pack_row is not None:
            pack_id = pack_row["id"]

            stale_rows = conn.execute(
                """
                SELECT bpi.id AS pack_item_id, d.id AS document_id, d.title, d.revision,
                       s.id AS successor_id, s.title AS successor_title,
                       s.revision AS successor_revision
                  FROM board_pack_item bpi
                  JOIN document d ON d.id = bpi.document_id AND d.workspace_id = bpi.workspace_id
                  JOIN document s ON s.id = d.superseded_by_id AND s.workspace_id = d.workspace_id
                 WHERE bpi.board_pack_id = %s AND d.sensitivity <= %s AND s.sensitivity <= %s
                 ORDER BY bpi.position ASC
                """,
                (pack_id, clearance, clearance),
            ).fetchall()
            stale = [
                StaleItem(
                    pack_item_id=str(r["pack_item_id"]),
                    document_id=str(r["document_id"]),
                    title=r["title"],
                    revision=r["revision"],
                    successor_id=str(r["successor_id"]),
                    successor_title=r["successor_title"],
                    successor_revision=r["successor_revision"],
                )
                for r in stale_rows
            ]
            stale_withheld = conn.execute(
                """
                SELECT count(*) AS withheld
                  FROM board_pack_item bpi
                  JOIN document d ON d.id = bpi.document_id AND d.workspace_id = bpi.workspace_id
                  JOIN document s ON s.id = d.superseded_by_id AND s.workspace_id = d.workspace_id
                 WHERE bpi.board_pack_id = %s AND d.sensitivity <= %s AND s.sensitivity > %s
                """,
                (pack_id, clearance, clearance),
            ).fetchone()["withheld"]

            unpacked_rows = conn.execute(
                """
                SELECT d.id, d.title, d.doc_type, d.revision
                  FROM meeting_document md
                  JOIN document d ON d.id = md.document_id AND d.workspace_id = md.workspace_id
                 WHERE md.meeting_id = %s AND d.sensitivity <= %s
                   AND NOT EXISTS (
                       SELECT 1 FROM board_pack_item bpi
                        WHERE bpi.board_pack_id = %s AND bpi.document_id = d.id)
                 ORDER BY md.assigned_at ASC, d.id
                """,
                (meeting_uuid, clearance, pack_id),
            ).fetchall()
            unpacked = [
                UnpackedDocument(
                    id=str(r["id"]), title=r["title"], doc_type=r["doc_type"], revision=r["revision"]
                )
                for r in unpacked_rows
            ]
            unpacked_withheld = conn.execute(
                """
                SELECT count(*) AS withheld
                  FROM meeting_document md
                  JOIN document d ON d.id = md.document_id AND d.workspace_id = md.workspace_id
                 WHERE md.meeting_id = %s AND d.sensitivity > %s
                   AND NOT EXISTS (
                       SELECT 1 FROM board_pack_item bpi
                        WHERE bpi.board_pack_id = %s AND bpi.document_id = d.id)
                """,
                (meeting_uuid, clearance, pack_id),
            ).fetchone()["withheld"]

            unlinked_rows = conn.execute(
                """
                SELECT a.id, a.title, a.position
                  FROM agenda_item a
                 WHERE a.meeting_id = %s
                   AND NOT EXISTS (
                       SELECT 1
                         FROM board_pack_item bpi
                         JOIN document d ON d.id = bpi.document_id AND d.workspace_id = bpi.workspace_id
                        WHERE bpi.board_pack_id = %s AND bpi.agenda_item_id = a.id
                          AND d.sensitivity <= %s)
                 ORDER BY a.position ASC
                """,
                (meeting_uuid, pack_id, clearance),
            ).fetchall()
            unlinked = [
                UnlinkedAgendaItem(id=str(r["id"]), title=r["title"], position=r["position"])
                for r in unlinked_rows
            ]

    return PackReview(
        meeting_id=str(meeting_uuid),
        pack=(
            PackRef(
                id=str(pack_row["id"]),
                title=pack_row["title"],
                status=pack_row["status"],
                version_no=pack_row["version_no"],
            )
            if pack_row is not None
            else None
        ),
        stale_items=stale,
        stale_withheld=stale_withheld,
        unpacked_assigned=unpacked,
        unpacked_assigned_withheld=unpacked_withheld,
        unlinked_agenda_items=unlinked,
        unresolved_commitments=_unresolved_commitments(workspace_id, today),
    )
