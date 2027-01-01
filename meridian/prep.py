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
    decision_id: str
    decision_title: str | None
    decision_status: str | None
    last_update_at: datetime | None
    last_update_note: str | None


@dataclass(frozen=True)
class ChangedCommitment:
    """Work that changed since the last meeting: how it stands now, and what happened, oldest first."""

    id: str
    title: str
    decision_id: str
    decision_title: str | None
    owner_name: str | None
    due_date: date | None
    status: str
    #: `{what, from, to, at}`. Owners are names.
    changes: list[dict]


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
    #: The start of the latest completed meeting before this one. None: there is none, and nothing is listed.
    changed_since: datetime | None
    changed_commitments: list[ChangedCommitment]
    changed_commitments_withheld: int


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
        ("""
            SELECT (SELECT max(p.scheduled_start) FROM meeting p
                     WHERE p.status = 'completed' AND p.scheduled_start < m.scheduled_start) AS since
              FROM meeting m WHERE m.id = %s
        """, (m_uuid,)),
        ("""
            SELECT id, version_no, status
              FROM board_pack
             WHERE meeting_id = %s
             ORDER BY version_no DESC, created_at DESC
             LIMIT 1
        """, (m_uuid,)),
        ("""
            SELECT c.id, c.title, c.status, c.due_date, c.sensitivity, b.full_name AS owner_name,
                   c.decision_id, d.title AS decision_title, d.status AS decision_status,
                   u.created_at AS last_update_at,
                   CASE WHEN c.sensitivity <= %(c)s THEN u.note END AS last_update_note
              FROM commitment c
              LEFT JOIN board_member b ON b.id = c.owner_board_member_id
              LEFT JOIN decision d ON d.id = c.decision_id AND d.sensitivity <= %(c)s
              LEFT JOIN LATERAL (
                   SELECT note, created_at FROM commitment_update
                    WHERE commitment_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) u ON true
             WHERE c.sensitivity <= 4 AND c.status IN ('open', 'in_progress', 'blocked')
             ORDER BY c.due_date ASC NULLS LAST, c.created_at DESC
        """, {"c": clearance}),
    )
    found = meeting.fetchone()
    if found is None:
        raise meetings.MeetingNotFound(str(m_uuid))
    since = found["since"]
    changed, changed_withheld = _changed_since(workspace_id, since, clearance) if since else ([], 0)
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
                decision_id=str(c["decision_id"]),
                decision_title=c["decision_title"],
                decision_status=c["decision_status"],
                last_update_at=c["last_update_at"],
                last_update_note=c["last_update_note"],
            )
            for c in open_work
        ],
        open_commitments_withheld=len(all_open) - len(open_work),
        changed_since=since,
        changed_commitments=changed,
        changed_commitments_withheld=changed_withheld,
    )


#: Fields of a correction, as the review names them.
_CORRECTED = {
    "owner_board_member_id": "owner", "due_date": "due_date", "title": "title",
    "accountable_team": "team", "detail": "detail",
}


def _changed_since(workspace_id: str, since: datetime, clearance: int) -> tuple[list[ChangedCommitment], int]:
    """Work that is new, moved or corrected after `since`, and how much of it is above the reader.

    Nothing of a hidden commitment leaves the database but its id, which is only counted.
    """
    rows, people = store.read(
        workspace_id,
        ("""
            WITH events AS (
                SELECT id AS commitment_id, 'new' AS what, NULL AS old, 'open' AS new,
                       NULL::jsonb AS changes, created_at AS at
                  FROM commitment
                 UNION ALL
                -- The status before is the one the earlier update moved to.
                SELECT commitment_id, 'status',
                       coalesce(lag(new_status) OVER (PARTITION BY commitment_id ORDER BY created_at, id), 'open'),
                       new_status, NULL, created_at
                  FROM commitment_update WHERE new_status IS NOT NULL
                 UNION ALL
                SELECT commitment_id, 'correction', NULL, NULL, changes, corrected_at
                  FROM record_correction WHERE commitment_id IS NOT NULL
            )
            SELECT c.id, e.what, e.at, c.sensitivity <= %(c)s AS visible,
                   CASE WHEN c.sensitivity <= %(c)s THEN e.old END AS old,
                   CASE WHEN c.sensitivity <= %(c)s THEN e.new END AS new,
                   CASE WHEN c.sensitivity <= %(c)s THEN e.changes END AS changes,
                   CASE WHEN c.sensitivity <= %(c)s THEN c.title END AS title,
                   CASE WHEN c.sensitivity <= %(c)s THEN c.decision_id END AS decision_id,
                   d.title AS decision_title,
                   CASE WHEN c.sensitivity <= %(c)s THEN b.full_name END AS owner_name,
                   CASE WHEN c.sensitivity <= %(c)s THEN c.due_date END AS due_date,
                   CASE WHEN c.sensitivity <= %(c)s THEN c.status END AS status
              FROM events e
              JOIN commitment c ON c.id = e.commitment_id
              LEFT JOIN board_member b ON b.id = c.owner_board_member_id
              LEFT JOIN decision d ON d.id = c.decision_id AND d.sensitivity <= %(c)s AND c.sensitivity <= %(c)s
             WHERE e.at > %(since)s
             ORDER BY c.due_date ASC NULLS LAST, c.created_at DESC, c.id, e.at
        """, {"c": clearance, "since": since}),
        ("SELECT id, full_name FROM board_member", ()),
    )
    names = {str(p["id"]): p["full_name"] for p in people.fetchall()}
    seen: dict[uuid.UUID, ChangedCommitment] = {}
    hidden: set[uuid.UUID] = set()
    for r in rows.fetchall():
        if not r["visible"]:
            hidden.add(r["id"])
            continue
        item = seen.get(r["id"])
        if item is None:
            item = seen[r["id"]] = ChangedCommitment(
                id=str(r["id"]), title=r["title"], decision_id=str(r["decision_id"]),
                decision_title=r["decision_title"], owner_name=r["owner_name"], due_date=r["due_date"],
                status=r["status"], changes=[],
            )
        if r["what"] == "new":
            item.changes.append({"what": "new", "from": None, "to": None, "at": r["at"]})
        elif r["what"] == "status":
            what = r["new"]
            if what == "in_progress":
                what = "reopened" if r["old"] == "blocked" else "started"
            item.changes.append({"what": what, "from": r["old"], "to": r["new"], "at": r["at"]})
        else:
            for field, moved in r["changes"].items():
                if field not in _CORRECTED:
                    continue
                old, new = moved["from"], moved["to"]
                if field == "owner_board_member_id":
                    old, new = names.get(old), names.get(new)
                item.changes.append({"what": _CORRECTED[field], "from": old, "to": new, "at": r["at"]})
    return list(seen.values()), len(hidden)
