"""What a record said before somebody changed it, and why (P6-C, FR-LIVE-04).

`decisions.update_decision`, `commitments.update_commitment` and `attendance.correct_attendee` call `record` in the
transaction that makes the change, so neither can happen without the other. Their
`*_history` functions check who is reading before they call `history`.
"""

import json
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal

Kind = Literal["decision", "commitment", "attendee"]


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
    quote: str
    #: The model's wording, which the reviewer may have changed before approving.
    suggested_text: str
    approved_by: str | None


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


def history(conn, kind: Kind, record_id: uuid.UUID, clearance: int) -> History:
    """Where a record came from and every correction, oldest first.

    The caller has already checked that the reader may see the record. The notes are checked
    again here, because the quote is their text and not the record's.
    """
    source = conn.execute(
        """
        SELECT d.title AS notes_title, s.quote, s.suggested_text, p.name AS approved_by
          FROM note_suggestion s
          JOIN meeting_note n ON n.id = s.note_id
          JOIN document d ON d.id = n.document_id
          LEFT JOIN principal p ON p.id = s.decided_by
         WHERE s.result_id = %s AND s.status = 'approved' AND d.sensitivity <= %s
        """,
        (record_id, clearance),
    ).fetchone()
    rows = conn.execute(
        f"""
        SELECT c.id, c.changes, c.reason, p.name AS corrected_by, c.corrected_at
          FROM record_correction c
          LEFT JOIN principal p ON p.id = c.corrected_by
         WHERE c.{kind}_id = %s
         ORDER BY c.corrected_at, c.id
        """,
        (record_id,),
    ).fetchall()
    return History(
        source=Source(**source) if source else None,
        corrections=[Correction(**{**r, "id": str(r["id"])}) for r in rows],
    )
