"""What a record said before somebody changed it, and why (P6-C, FR-LIVE-04).

`decisions.update_decision`, `commitments.update_commitment`, `attendance.correct_attendee` and
`documents.raise_level` call `record` in the transaction that makes the change, so neither can happen without the other. Their
`*_history` functions tell `history` what makes the record readable.
"""

import json
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal

from callosum import store

Kind = Literal["decision", "commitment", "attendee", "document"]


@dataclass(frozen=True)
class Correction:
    id: str
    #: Field name to its old and new value: `{"title": {"from": "…", "to": "…"}}`.
    changes: dict[str, dict[str, str | None]]
    reason: str
    corrected_by: str | None
    corrected_at: datetime


@dataclass(frozen=True)
class Source:
    """The words in the meeting notes a record was approved from."""

    notes_title: str
    #: None when part of the notes is above the reader's clearance, so they cannot open them.
    document_id: str | None
    quote: str
    #: The model's wording, which the reviewer may have changed before approving.
    suggested_text: str
    approved_by: str | None
    #: The notes were corrected since. Nothing here changes by itself, so somebody has to look.
    notes_corrected: bool = False


@dataclass(frozen=True)
class History:
    #: None for a record that did not come from meeting notes.
    source: Source | None
    corrections: list[Correction]


def _text(value: Any) -> str | None:
    if value is None:
        return None
    return value.isoformat() if isinstance(value, date) else str(value)


def differences(before: dict[str, Any], after: dict[str, Any], fields: list[str]) -> dict[str, dict[str, str | None]]:
    """The `fields` whose stored value moved. Empty when the edit changed nothing."""
    return {
        f: {"from": _text(before[f]), "to": _text(after[f])} for f in fields if before[f] != after[f]
    }


def record(
    conn,
    kind: Kind,
    record_id: uuid.UUID,
    changes: dict[str, dict[str, str | None]],
    reason: str,
    *,
    actor_principal_id: str | None,
    workspace_id: str,
) -> None:
    """Keeps one correction, on the caller's open transaction."""
    conn.execute(
        f"INSERT INTO record_correction ({kind}_id, changes, reason, corrected_by, workspace_id)"
        " VALUES (%s, %s, %s, %s, %s)",
        (record_id, json.dumps(changes), reason.strip(), actor_principal_id, workspace_id),
    )


def history(
    workspace_id: str, kind: Kind, record_id: uuid.UUID, clearance: int, visible: str, params: tuple
) -> History | None:
    """Where a record came from and every correction, oldest first. None if the reader may not see the record.

    `visible` is the SELECT that finds the record if they may. All three go in one round trip, so it stands
    inside the other two as well: each one alone gives nothing of a record the reader may not see. The notes
    are checked besides, because the quote is their text and not the record's.
    """
    seen, source, rows = store.read(workspace_id, (visible, params), (
        f"""
        SELECT d.title AS notes_title, s.quote, s.suggested_text, p.name AS approved_by,
               -- The rule of `documents.read_text`.
               CASE WHEN NOT EXISTS (SELECT 1 FROM chunk c WHERE c.document_id = d.id AND c.sensitivity > %s)
                    THEN d.id::text END AS document_id,
               EXISTS (SELECT 1 FROM meeting_note newer JOIN document nd ON nd.id = newer.document_id
                        WHERE newer.corrects_id = n.id AND nd.sensitivity <= %s) AS notes_corrected
          FROM note_suggestion s
          JOIN meeting_note n ON n.id = s.note_id
          JOIN document d ON d.id = n.document_id
          LEFT JOIN principal p ON p.id = s.decided_by
         WHERE s.result_id = %s AND s.status = 'approved' AND d.sensitivity <= %s AND EXISTS ({visible})
        """,
        (clearance, clearance, record_id, clearance, *params),
    ), (
        f"""
        SELECT c.id, c.changes, c.reason, p.name AS corrected_by, c.corrected_at
          FROM record_correction c
          LEFT JOIN principal p ON p.id = c.corrected_by
         WHERE c.{kind}_id = %s AND EXISTS ({visible})
         ORDER BY c.corrected_at, c.id
        """,
        (record_id, *params),
    ))
    if seen.fetchone() is None:
        return None
    source, rows = source.fetchone(), rows.fetchall()
    return History(
        source=Source(**source) if source else None,
        corrections=[Correction(**{**r, "id": str(r["id"])}) for r in rows],
    )
