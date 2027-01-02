"""The review of what the model read in documents, before any of it becomes memory (P4).

Intake queues each name and relationship the engine could verify. A person approves or
rejects every one here, and `store.approve` stays the only way into the graph (`rules.md`
§2). Until this module, only the command line could approve, for one fixed workspace and
without recording who did it.

**This counts what it withholds (ADR-018).** The queue claims to be what is waiting, so an
empty list over a hidden one would read as "everything is reviewed".
"""

from __future__ import annotations

import json
import logging
import re
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from neo4j.exceptions import DriverError, Neo4jError

from callosum import conflicts, extract, graph, ingest, store
from meridian import audit
from meridian.graph import shared_driver

log = logging.getLogger(__name__)

#: One page of the queue. `total` says how many there are.
PAGE = 50

_NO_GRAPH = "Institutional memory is not available right now, so this still waits. Try again later."

#: A fact is read under the clearance of both its document and its chunk, like `graph.py`.
_SOURCE = """
      FROM proposed_change p
      JOIN document d ON d.id = p.document_id AND d.workspace_id = p.workspace_id
      JOIN chunk c ON c.id = p.chunk_id AND c.workspace_id = p.workspace_id
"""


class FactError(ValueError):
    """Base class for fact-review errors."""


class FactNotFound(FactError):
    """No such fact, or its source is above the caller's clearance."""


class FactLockedError(FactError):
    """The state refuses it: already decided, or a name it needs is not approved yet."""


@dataclass(frozen=True)
class Twin:
    """The same name under another type. The engine finds things by name alone, so a statement goes to both."""

    type: str
    #: The ids of those that still wait.
    waiting: list[str]
    approved: bool


@dataclass(frozen=True)
class Fact:
    """A name (`source` and `type`) or a relationship (`source`, `type`, `target`)."""

    id: str
    kind: str
    source: str
    type: str
    target: str | None
    #: What else the model recorded about a name. It goes into the graph, so it is shown.
    attributes: dict[str, Any]
    #: For a name that waits: what else has it, as far as the caller may read.
    twins: list[Twin]
    #: The exact words that support a relationship. A name has none.
    quote: str | None
    #: The label of the turn the quote stands in. Only for a transcript, and None when it cannot be told.
    speaker: str | None
    #: False for a name its passage never uses: the model's own wording, or its invention.
    in_text: bool
    #: The sentence that first uses a name, or a bare name could not be judged.
    line: str | None
    document_id: str
    document_title: str
    #: A newer version has replaced the document, so what it says may be out of date.
    replaced: bool
    created_at: datetime


@dataclass(frozen=True)
class FactQueue:
    #: The first `PAGE` facts the caller may read. A document's names come before its
    #: relationships, which need them.
    facts: list[Fact]
    total: int
    withheld: int
    #: How many of `total` each document has.
    by_document: dict[str, int]


def list_facts(*, clearance: int, workspace_id: str) -> FactQueue:
    """The facts waiting for a person, oldest document first."""
    # One statement, so the list and the counts describe the same moment (#240).
    listed, counted = store.read(workspace_id, (
        f"""
            WITH waiting AS (
                SELECT p.id, p.kind, p.payload, p.quote, p.created_at, c.text,
                       p.quote_start - c.start_char AS quote_at,
                       d.id AS document_id, d.title, d.superseded_by_id IS NOT NULL AS replaced, d.doc_type, d.ingested_at, c.ordinal,
                       greatest(d.sensitivity, c.sensitivity) <= %(c)s AS readable
                {_SOURCE}
                 WHERE p.status = 'pending'
            ), counts AS (
                SELECT count(*) FILTER (WHERE readable) AS total,
                       count(*) FILTER (WHERE NOT readable) AS withheld
                  FROM waiting
            ), page AS MATERIALIZED (
                SELECT * FROM waiting WHERE readable
                 ORDER BY ingested_at, document_id, kind, ordinal, created_at, id LIMIT %(page)s
            ), named AS MATERIALIZED (
                SELECT p.payload->>'name' AS name, p.payload->>'type' AS type, bool_or(p.status = 'approved') AS approved,
                       coalesce(array_agg(p.id::text ORDER BY p.id) FILTER (WHERE p.status = 'pending'), '{{}}') AS waiting
                {_SOURCE}
                 WHERE p.kind = 'add_entity' AND p.status IN ('pending', 'approved')
                   AND greatest(d.sensitivity, c.sensitivity) <= %(c)s
                   AND p.payload->>'name' IN (SELECT payload->>'name' FROM page WHERE kind = 'add_entity')
                 GROUP BY 1, 2
            )
            SELECT counts.total, counts.withheld, w.*,
                   CASE WHEN w.kind = 'add_entity' THEN (
                       SELECT jsonb_agg(jsonb_build_object('type', n.type, 'waiting', n.waiting, 'approved', n.approved) ORDER BY n.type)
                         FROM named n WHERE n.name = w.payload->>'name' AND n.type <> w.payload->>'type') END AS twins
              FROM counts
              LEFT JOIN page w ON true
             ORDER BY w.ingested_at, w.document_id, w.kind, w.ordinal, w.created_at, w.id
            """,
        {"c": clearance, "page": PAGE},
    ), (
        f"""
        SELECT d.id::text AS id, count(*) AS n {_SOURCE}
         WHERE p.status = 'pending' AND greatest(d.sensitivity, c.sensitivity) <= %s GROUP BY d.id
        """,
        (clearance,),
    ))
    rows = listed.fetchall()
    return FactQueue(
        facts=[_fact(r) for r in rows if r["id"] is not None],
        total=rows[0]["total"],
        withheld=rows[0]["withheld"],
        by_document={r["id"]: r["n"] for r in counted},
    )


@dataclass(frozen=True)
class RejectedFact(Fact):
    reason: str | None
    decided_by: str | None
    decided_at: datetime | None


@dataclass(frozen=True)
class RejectedFacts:
    #: The newest `PAGE` the caller may read.
    facts: list[RejectedFact]
    total: int
    withheld: int


def list_rejected(*, clearance: int, workspace_id: str) -> RejectedFacts:
    """The facts a person turned down, newest first."""
    rows = store.read(workspace_id, (
        f"""
            WITH rejected AS (
                SELECT p.id, p.kind, p.payload, p.quote, p.created_at, c.text,
                       p.quote_start - c.start_char AS quote_at,
                       d.id AS document_id, d.title, d.superseded_by_id IS NOT NULL AS replaced, d.doc_type,
                       p.review_reason, p.reviewed_by, p.reviewed_at,
                       greatest(d.sensitivity, c.sensitivity) <= %(c)s AS readable
                {_SOURCE}
                 WHERE p.status = 'rejected'
            ), counts AS (
                SELECT count(*) FILTER (WHERE readable) AS total,
                       count(*) FILTER (WHERE NOT readable) AS withheld
                  FROM rejected
            )
            SELECT counts.total, counts.withheld, r.*, w.name AS decided_by
              FROM counts
              LEFT JOIN (SELECT * FROM rejected WHERE readable
                          ORDER BY reviewed_at DESC NULLS LAST, id LIMIT %(page)s) r ON true
              LEFT JOIN principal w ON w.id = r.reviewed_by
             ORDER BY r.reviewed_at DESC NULLS LAST, r.id
            """,
        {"c": clearance, "page": PAGE},
    ))[0].fetchall()
    return RejectedFacts(
        facts=[
            RejectedFact(**vars(_fact(r)), reason=r["review_reason"],
                         decided_by=r["decided_by"], decided_at=r["reviewed_at"])
            for r in rows if r["id"] is not None
        ],
        total=rows[0]["total"],
        withheld=rows[0]["withheld"],
    )


def _sentence(text: str, start: int, end: int) -> str:
    """The sentence round a span, or the line where a sentence runs on."""
    before = [m.end() for m in re.finditer(r"[.!?]\s+|\n", text[:start])]
    after = re.search(r"[.!?](?=\s|$)|\n", text[end:])
    return text[before[-1] if before else 0 : end + after.end() if after else len(text)].strip()


def _fact(row: dict) -> Fact:
    payload = row["payload"]
    name = row["kind"] == "add_entity"
    span = ingest.locate(payload.get("name") or "", row["text"]) if name else None
    # Where the verifier found it, not where the same words first occur: two people may have said them.
    said = row["quote_at"] if row["doc_type"] == "transcript" else None
    return Fact(
        id=str(row["id"]),
        kind=row["kind"],
        source=payload.get("name") or payload.get("source") or "",
        type=payload.get("type") or "",
        target=payload.get("target"),
        attributes=payload.get("attributes") or {},
        twins=[Twin(**t) for t in row.get("twins") or []],
        quote=row["quote"],
        speaker=None if said is None else extract.speaker_at(row["text"], said),
        in_text=not name or span is not None,
        line=_sentence(row["text"], *span) if span else None,
        document_id=str(row["document_id"]),
        document_title=row["title"],
        replaced=row["replaced"],
        created_at=row["created_at"],
    )


def _locked(conn, fact_id: str, clearance: int) -> dict:
    """Lock one fact the caller may read."""
    row = conn.execute(
        f"""
        SELECT p.id, p.kind, p.status, p.payload, p.document_id {_SOURCE}
         WHERE p.id = %s AND d.sensitivity <= %s AND c.sensitivity <= %s
           FOR UPDATE OF p
        """,
        (uuid.UUID(str(fact_id)), clearance, clearance),
    ).fetchone()
    if row is None:
        raise FactNotFound(str(fact_id))
    return row


def _waiting(conn, fact_id: str, clearance: int) -> dict:
    """Lock one fact for a decision, or say why there is nothing to decide."""
    row = _locked(conn, fact_id, clearance)
    if row["status"] != "pending":
        raise FactLockedError(f"Somebody already decided this one: it was {row['status']}.")
    return row


def _audit_fact(conn, fact: dict, action: str, actor_principal_id: str, workspace_id: str, **extra) -> None:
    # `audit` is the aggregate type the duplicate-name review uses too. Ids only: the fact
    # may be more sensitive than a reader of the trail.
    audit.record_audit_event(
        conn,
        aggregate_type="audit",
        aggregate_id=fact["id"],
        action=action,
        actor_principal_id=actor_principal_id,
        payload={"queue": "proposed_change", "kind": fact["kind"], "document_id": str(fact["document_id"]), **extra},
        workspace_id=workspace_id,
    )


def approve_fact(
    fact_id: str,
    *,
    clearance: int,
    workspace_id: str,
    actor_principal_id: str,
    schedule: Callable[..., Any] | None = None,
    reason: str | None = None,
) -> None:
    """Put one fact into the graph, in the name of the person who approved it.

    Raises `GraphStoreError` (503) when Neo4j is unavailable; the fact stays waiting.
    """
    try:
        # Not the 60 s default, which suits a CLI run: an outage must not hold a worker.
        with store.neo(wait=2.0) as driver:
            kind = _approve(
                driver, fact_id, clearance=clearance, workspace_id=workspace_id,
                actor_principal_id=actor_principal_id, reason=(reason or "").strip() or None,
            )
    except (DriverError, Neo4jError, OSError) as exc:
        log.exception("could not write an approved fact to the graph")
        raise graph.GraphStoreError(_NO_GRAPH) from exc
    if kind == "add_entity":
        (schedule or (lambda fn, *args: fn(*args)))(scan_for_duplicates, workspace_id)


def _approve(driver, fact_id, *, clearance: int, workspace_id: str, actor_principal_id: str, reason: str | None = None) -> str:
    """One fact, one transaction, one audit event. Returns its kind."""
    with store.pg(workspace_id) as conn:
        fact = _waiting(conn, fact_id, clearance)
        try:
            store.approve(conn, driver, fact["id"], uuid.UUID(str(actor_principal_id)))
        except ValueError as exc:
            if fact["kind"] != "add_relationship":
                raise
            # The row is locked and waiting, so what is left is a missing endpoint.
            raise FactLockedError(_missing_name(conn, fact["payload"], clearance)) from exc
        # `store.approve` is frozen, so the reason goes in beside it, in the same transaction.
        conn.execute("UPDATE proposed_change SET review_reason = %s WHERE id = %s", (reason, fact["id"]))
        _audit_fact(conn, fact, "approved", actor_principal_id, workspace_id, reason_chars=len(reason or ""))
        return fact["kind"]


@dataclass(frozen=True)
class NotApproved:
    id: str
    why: str


@dataclass(frozen=True)
class ApprovedFacts:
    approved: list[str]
    left: list[NotApproved]


def approve_facts(
    fact_ids: list[str],
    *,
    clearance: int,
    workspace_id: str,
    actor_principal_id: str,
    schedule: Callable[..., Any] | None = None,
) -> ApprovedFacts:
    """The facts a person ticked, each approved on its own (Devguru, 2027-01-02).

    One that cannot be approved does not hold up the others, and comes back with the reason. Names go
    first, because a relationship needs its two.
    """
    names = {
        str(r["id"]) for r in store.read(workspace_id, (
            "SELECT id FROM proposed_change WHERE id = ANY(%s) AND kind = 'add_entity'",
            ([uuid.UUID(str(i)) for i in fact_ids],),
        ))[0].fetchall()
    }
    approved: list[str] = []
    left: list[NotApproved] = []
    scan = False
    try:
        with store.neo(wait=2.0) as driver:
            for fact_id in sorted(dict.fromkeys(map(str, fact_ids)), key=lambda i: i not in names):
                try:
                    scan |= _approve(
                        driver, fact_id, clearance=clearance, workspace_id=workspace_id, actor_principal_id=actor_principal_id
                    ) == "add_entity"
                    approved.append(fact_id)
                except FactNotFound:
                    left.append(NotApproved(fact_id, "It is not in the list any more."))
                except FactLockedError as exc:
                    left.append(NotApproved(fact_id, str(exc)))
    except (DriverError, Neo4jError, OSError) as exc:
        log.exception("could not write approved facts to the graph")
        if not approved:
            raise graph.GraphStoreError(_NO_GRAPH) from exc
        done = {*approved, *(n.id for n in left)}
        left += [NotApproved(i, _NO_GRAPH) for i in dict.fromkeys(map(str, fact_ids)) if i not in done]
    if scan:
        (schedule or (lambda fn, *args: fn(*args)))(scan_for_duplicates, workspace_id)
    return ApprovedFacts(approved, left)


def _missing_name(conn, payload: dict, clearance: int) -> str:
    """Why a relationship cannot be approved: a name still waits, or was turned down for good."""
    names = conn.execute(
        f"""
        SELECT p.payload->>'name' AS name, bool_and(p.status = 'rejected') AS rejected {_SOURCE}
         WHERE p.kind = 'add_entity' AND p.payload->>'name' = ANY(%s)
           AND d.sensitivity <= %s AND c.sensitivity <= %s
         GROUP BY 1 HAVING NOT bool_or(p.status = 'approved') ORDER BY 1
        """,
        ([payload["source"], payload["target"]], clearance, clearance),
    ).fetchall()
    rejected = next((n for n in names if n["rejected"]), None)
    if rejected is None and names:
        return "Approve " + " and ".join(f'"{n["name"]}"' for n in names) + " first. " + ("They are names" if len(names) > 1 else "It is a name") + " in this list."
    if rejected is None:
        return "Approve both names first. One of them is not in the memory yet."
    return (f"The name \"{rejected['name']}\" was rejected, so this cannot be approved. "
            "Bring the name back and approve it first, or reject this too.")


def reject_fact(
    fact_id: str, *, clearance: int, workspace_id: str, actor_principal_id: str, reason: str | None = None
) -> None:
    """Turn one fact down. It stays on file as rejected and never reaches the graph.

    Refused when an approval got as far as the graph and broke off: the list would say "rejected" of
    something the memory goes on telling.
    """
    try:
        driver = shared_driver()
        with store.pg(workspace_id) as conn:
            reason = (reason or "").strip() or None
            fact = _waiting(conn, fact_id, clearance)
            if graph.GraphGateway(driver).holds(
                graph.GraphContext(workspace_id=workspace_id), fact["kind"], fact["payload"]
            ) and not _approved_twin(conn, fact):
                raise FactLockedError("An approval of this broke off, and it is already in the memory. Approve it to finish.")
            conn.execute(
                "UPDATE proposed_change SET status = 'rejected', reviewed_by = %s, reviewed_at = now(),"
                " review_reason = %s WHERE id = %s",
                (uuid.UUID(str(actor_principal_id)), reason, fact["id"]),
            )
            _audit_fact(conn, fact, "rejected", actor_principal_id, workspace_id, reason_chars=len(reason or ""))
    except (DriverError, Neo4jError, OSError) as exc:
        log.exception("could not ask the graph about a rejected fact")
        raise graph.GraphStoreError(_NO_GRAPH) from exc


def _approved_twin(conn, fact: dict) -> bool:
    """The same words of the same passage were proposed twice, and the other one is approved."""
    keys = ("chunk_id", "type", "name") if fact["kind"] == "add_entity" else ("chunk_id", "type", "source", "target")
    return conn.execute(
        "SELECT 1 FROM proposed_change WHERE status = 'approved' AND kind = %s AND payload @> %s::jsonb LIMIT 1",
        (fact["kind"], json.dumps({key: fact["payload"][key] for key in keys})),
    ).fetchone() is not None


def return_fact(fact_id: str, *, clearance: int, workspace_id: str, actor_principal_id: str) -> None:
    """Make a rejected fact wait for review again. The trail keeps who rejected it."""
    with store.pg(workspace_id) as conn:
        fact = _locked(conn, fact_id, clearance)
        if fact["status"] != "rejected":
            raise FactLockedError("Only a rejected fact can be brought back.")
        conn.execute(
            "UPDATE proposed_change SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL,"
            " review_reason = NULL WHERE id = %s",
            (fact["id"],),
        )
        _audit_fact(conn, fact, "status_changed", actor_principal_id, workspace_id, from_status="rejected")


#: The companies whose names are being compared, and whether to do it once more after that.
_scans: dict[str, bool] = {}
_scans_lock = threading.Lock()


def scan_for_duplicates(workspace_id: str) -> None:
    """Queue look-alike names for `/entity-conflicts`. A failure is logged, never raised.

    One at a time for each company: twenty names approved one by one would compare all of them twenty times,
    side by side. What is approved during a comparison is seen by one more after it.

    shortcut: compares every pair of names after each approved one; past a few thousand
    names, compare only the new one.
    """
    with _scans_lock:
        if workspace_id in _scans:
            _scans[workspace_id] = True
            return
        _scans[workspace_id] = False
    while True:
        try:
            with store.neo(wait=2.0) as driver, store.pg(workspace_id) as conn:
                conflicts.detect_conflicts(conn, driver, workspace_id=workspace_id)
        except Exception:  # noqa: BLE001 - the approval stands; the next one scans again
            log.exception("could not look for duplicate names in workspace %s", workspace_id)
        with _scans_lock:
            if not _scans[workspace_id]:
                del _scans[workspace_id]
                return
            _scans[workspace_id] = False
