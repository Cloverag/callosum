"""Lists in pages (T11): a keyset cursor, so a record added between two pages neither repeats nor hides one."""

import datetime as dt
import uuid

from fastapi import Response
from pydantic_core import to_json

#: One request may not ask for more.
MOST = 500


def read_cursor(after: str, *kinds, error: type[Exception]) -> list:
    """The parts of a cursor, each parsed by its kind; `error` if somebody made it up."""
    parts = after.split("|")
    try:
        if len(parts) != len(kinds):
            raise ValueError
        return [kind(part) for kind, part in zip(kinds, parts)]
    except ValueError:
        raise error("unknown page cursor") from None


moment = dt.datetime.fromisoformat
record_id = uuid.UUID


def day_or_never(text: str) -> str:
    """A due date, or Postgres's `infinity` for work with none (it sorts last)."""
    return text and dt.date.fromisoformat(text).isoformat() or "infinity"


def brief_json(rows: list[dict]) -> Response:
    """Rows as they come from Postgres, written as the full records are. About ten times faster than `jsonable_encoder`."""
    return Response(to_json(rows), media_type="application/json")
