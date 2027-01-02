"""Document intake, reads, and institutional memory lifecycle (Meridian P4).

This module owns document ingestion, chunking, embedding generation, Neo4j chunk
bridging, verified extraction, clearance-gated document retrieval, and quarantine
reporting.

---------------------------------------------------------------------------
INVARIANTS
---------------------------------------------------------------------------
1. **One way to the raw text**: `read_text`, for one document at a time, under the
   caller's clearance (ADR-020). `_COLUMNS` excludes `raw_text`, `content_hash`, and
   `metadata`, so every other read returns a document's identity, not its contents.
2. **Clearance-filtered (fail-closed)**: `clearance` is a required argument on **every**
   read path, quarantine included. A document above the caller's clearance is absent
   (404), never redacted.
3. **No zero-vector corruption (Option A)**: If embedding generation fails, intake
   aborts immediately with `EmbeddingProviderError` without writing corrupt vectors.
4. **Graph bridge integrity, by replay rather than by compensation**: chunk ids are
   derived deterministically, so the graph write is idempotent and a crashed intake
   heals on retry. See `_chunk_id`.
5. **Deduplication**: Multi-tenant deduplication by `(workspace_id, content_hash)`.
6. **Mandatory verified extraction**: All ingested chunks undergo quote verification;
   verified claims are queued in `proposed_change` and unverified claims in
   `extraction_failure`. Extraction holds **no** database connection.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any

import psycopg
from neo4j.exceptions import DriverError, Neo4jError

from callosum import extract, graph, ingest, llm, store
from callosum.config import settings
from callosum.store import DEFAULT_WORKSPACE_ID
from meridian import audit, corrections, paging

log = logging.getLogger(__name__)

#: Columns a board reader may see. Excludes raw_text, content_hash, and metadata, except
#: the one metadata key that says whether the model has read the document.
_COLUMNS = (
    "id, title, doc_type, source_uri, sensitivity, authored_at, ingested_at, "
    "revision, superseded_by_id, metadata->>'extraction' AS extraction"
)

#: Every clearance-filtered read of a document, with the successor pointer redacted.
#:
#: ---------------------------------------------------------------------------
#: WHY `superseded_by_id` IS NOT SAFE TO RETURN UNCONDITIONALLY
#: ---------------------------------------------------------------------------
#: A revision may sit ABOVE its predecessor's sensitivity (`supersede_document` refuses
#: a downgrade, not an upgrade). So a document a caller may read can be superseded by
#: one they may not, and returning the raw pointer hands them its id.
#:
#: An id looks harmless -- it resolves to 404 for them, and the withheld COUNT already
#: discloses that a revision exists. It is not harmless, because these ids are not
#: opaque. `_document_id` is `uuid5(_INTAKE_NAMESPACE, f"{workspace_id}:{content_hash}")`
#: and the namespace is a fixed public constant in this file. Anyone holding a candidate
#: plaintext can compute the id and compare it. That turns "here is an id you cannot
#: resolve" into a **content-confirmation oracle** for a document above their clearance:
#: guess the text, derive the id, check for a match. It is the leaked-memo scenario from
#: #147 without even needing intake.
#:
#: So the pointer is resolved through a LEFT JOIN and nulled when the successor is above
#: the caller's clearance. The join also nulls it when the successor is gone (`0023`'s
#: `ON DELETE SET NULL` leaves no row to join), which is the correct answer there too.
#:
#: The FIRST bound parameter is always the caller's clearance.
_DOCUMENT_SELECT = """
    SELECT d.id, d.title, d.doc_type, d.source_uri, d.sensitivity, d.authored_at,
           d.ingested_at, d.revision, d.metadata->>'extraction' AS extraction,
           CASE WHEN s.sensitivity <= %s THEN d.superseded_by_id END AS superseded_by_id
      FROM document d
      LEFT JOIN document s
             ON s.id = d.superseded_by_id
            AND s.workspace_id = d.workspace_id
"""

#: The full clearance ladder, from `schema/postgres.sql`. Mirrored as a constant so the
#: gap below is checkable in a test rather than being two numbers in two files that
#: drift apart silently.
LADDER_LEVELS = (0, 1, 2, 3, 4)  # public, investor, internal, confidential, restricted

#: What intake accepts. **Deliberately narrower than the ladder** — `4 restricted` is
#: founder-only and reserved pending the policy questions in #143: who may create at
#: that level, whether founder-only is a role or a clearance, and what audit it carries.
#: Widening this without answering them would open the write-side hole that
#: `SensitivityAboveClearanceError` exists to close, at the most sensitive tier there is.
ACCEPTED_SENSITIVITIES = (0, 1, 2, 3)

#: Namespace for the deterministic document/chunk ids minted below. A fixed constant,
#: never regenerated — changing it would make every future retry mint new ids and
#: silently break the replay-safety this exists to provide.
_INTAKE_NAMESPACE = uuid.UUID("038ccca2-775d-569a-8895-712bfe0451bd")

#: Reason recorded when extraction *raised* for a chunk, as opposed to running and
#: rejecting an edge. Deliberately not a `callosum.ontology.FailureReason`: those four
#: values are verdicts the verifier reached about an edge the model emitted, and this is
#: the absence of any edge at all. Adding it to that enum would also mean an
#: `ONTOLOGY_VERSION` bump, which would restamp every eval row for a product-layer
#: concern.
_EXTRACTION_ERROR = "extraction_error"

#: `document.metadata` mark for a document whose extraction has not been recorded yet.
#: Written with the document, so a restart that loses the background job leaves a trace.
_PENDING = json.dumps({"extraction": "pending"})


def _finished(unread: list[uuid.UUID]) -> str:
    """The mark once every part was tried: `failed` keeps the parts no model has read."""
    return json.dumps({"extraction": "failed" if unread else "done", "unread": [str(c) for c in unread]})


def _chunk(text: str) -> list[ingest.Chunk]:
    """`ingest.chunk`, with any part it could not split cut at line ends.

    It splits on blank lines, then sentences, so a long bullet list with no full stops comes
    back as one part, larger than the models read. It is frozen (`rules.md` §1); the parts it
    already splits are left as they are.
    """
    target = settings().chunk_tokens * ingest.CHARS_PER_TOKEN
    spans: list[tuple[int, int]] = []
    for c in ingest.chunk(text):
        start = c.start_char
        while len(c.text) > 2 * target and c.end_char - start > target:
            window = start + target
            cut = max(text.rfind("\n", start + 1, window), 0) or max(text.rfind(" ", start + 1, window), 0) or window
            if text[start:cut].strip():
                spans.append((start, cut))
            start = cut
        if text[start:c.end_char].strip():
            spans.append((start, c.end_char))
    return [ingest.Chunk(i, text[a:b], a, b) for i, (a, b) in enumerate(spans)]


def _chunk_id(workspace_id: uuid.UUID, content_hash: str, ordinal: int) -> uuid.UUID:
    """The chunk's id, derived rather than random — so a retry replays onto the graph.

    `AGENTS.md` invariant 7 makes graph-first writes safe *because* `MERGE` is
    idempotent: a crash is repaired by re-running. A `uuid4()` per attempt breaks that —
    a retry does not replay onto the same nodes, it MERGEs a **second** set, and because
    the first attempt never committed to Postgres the content-hash pre-check does not
    catch the retry either. Those orphans have ids that exist nowhere in Postgres, so
    nothing can ever collect them.

    **`workspace_id` is in the key, and that is not decoration.** Migration `0022`
    deliberately scopes dedup to `(workspace_id, content_hash)` so two tenants may hold
    byte-identical documents. Derive the id from the hash alone and those two tenants
    mint the *same* chunk ids — and `MERGE` would then fuse their bridge nodes into one,
    which is a cross-tenant leak created by the very migration that permits the
    duplicate. Verified: `uuid5(ns, f"{h}:0")` collides across workspaces;
    `uuid5(ns, f"{ws}:{h}:0")` does not.
    """
    return uuid.uuid5(_INTAKE_NAMESPACE, f"{workspace_id}:{content_hash}:{ordinal}")


def _document_id(workspace_id: uuid.UUID, content_hash: str) -> uuid.UUID:
    """The document's id, derived on the same principle and the same key material.

    Consistent with the `(workspace_id, content_hash)` unique index: one document per
    content per tenant, so its identity may as well *be* that pair. A retry after a
    crashed intake therefore rebuilds the identical document and chunk nodes rather than
    a parallel set.
    """
    return uuid.uuid5(_INTAKE_NAMESPACE, f"{workspace_id}:{content_hash}")


class DocumentError(Exception):
    """Base for document domain errors."""


class DocumentPageValidationError(DocumentError):
    """A page cursor nobody was given; mapped to 422 by its name."""


class DocumentNotFound(DocumentError):
    """No such document, or one above the caller's clearance."""


#: For the reader. What went wrong is the cause, and the log has it.
_NO_GRAPH = "Institutional memory is not available right now. Nothing was saved. Try again later."


class DuplicateDocumentError(DocumentError):
    """Document with identical content hash already exists in this tenant workspace."""


class InvalidSensitivityError(DocumentError):
    """Sensitivity level outside the range intake accepts (0..3).

    **Not the full ladder.** `schema/postgres.sql` defines five levels, 0..4, and
    `4 restricted` (founder-only) is deliberately not reachable through intake — see
    the decision on #143. Until it is settled who may create restricted documents,
    whether founder-only is a role or a clearance, and what audit that carries, the
    bound stays at 3 by decision rather than by oversight.

    This docstring used to read "the valid clearance ladder (0..3)", which is what made
    an intentional bound look like an off-by-one against a five-level ladder.
    """


class SensitivityAboveClearanceError(DocumentError):
    """A principal tried to file a document above their own clearance.

    Named for the authority rule rather than the comparison: the caller is not
    permitted to create at that level, which is a different statement from the value
    being out of range (`InvalidSensitivityError`). The two must stay distinguishable —
    a client that cannot tell them apart cannot tell the user whether to pick a lower
    level or ask for clearance.

    **The refusal is a refusal, never a clamp** (#143). Filing at a lower level than
    asked would tell the caller their document is protected at a level it is not.
    """


class DocumentAlreadySupersededError(DocumentError):
    """This document has already been replaced; the chain admits one successor.

    A 409 rather than a 422 (registered explicitly in `meridian/api/errors.py`, because
    the name carries none of the suffixes the taxonomy's naming pass recognises). The
    request was well-formed and the caller may well be permitted; the *state* refuses it,
    and the caller's move is to re-read the chain and supersede its head instead of
    fixing their input.

    `document` has no `version` column and therefore no `expected_version` and no stale
    check. That is deliberate rather than an omission: a document's mutable state is
    one nullable pointer and a level that only goes up (`raise_level`), so "already
    superseded" IS the concurrency conflict. Adding a version counter would model a
    lost-update problem this table cannot have.
    """


class DocumentLockedError(DocumentError):
    """The document's state refuses it: there is nothing to read again."""


class SensitivityDowngradeError(DocumentError):
    """A revision may not be filed below the sensitivity of the document it replaces.

    **The security core of supersession.** A corrected copy of a confidential document
    filed as public republishes its lineage -- the text, the title, and the fact the board
    holds such a document -- one clearance rung down. Content-hash dedup cannot catch it,
    because a correction is by definition different bytes.

    A refusal, never a clamp, for the reason recorded on `SensitivityAboveClearanceError`
    (#143): filing at a level the caller did not choose tells them their document is
    protected at a level it is not.

    A revision may go *up*. Discovering that a document is more sensitive than first
    thought is a legitimate correction, and it withdraws access rather than granting it.
    """


@dataclass(frozen=True)
class Document:
    id: str
    title: str
    doc_type: str
    source_uri: str | None
    sensitivity: int
    authored_at: datetime | None
    ingested_at: datetime
    #: 1-based position in the supersession chain (`0024_document_version`). A document
    #: filed by ordinary intake is revision 1 and stays there.
    revision: int = 1
    #: The revision that replaced this one, or None.
    #:
    #: **None also means "replaced by something you may not read."** Every read path
    #: resolves this through `_DOCUMENT_SELECT`, which nulls it when the successor is
    #: above the caller's clearance -- see the note there for why an unresolvable id is a
    #: content-confirmation oracle rather than a harmless handle. `version_chain`'s
    #: `withheld` count is where a caller learns that later revisions exist.
    superseded_by_id: str | None = None
    #: Whether the model has read it for facts: `pending`, `done`, or `failed` when some part
    #: could not be read and `retry_extraction` may be asked for.
    extraction: str = "done"


@dataclass(frozen=True)
class QuarantineItem:
    id: uuid.UUID
    workspace_id: uuid.UUID
    document_id: uuid.UUID | None
    chunk_id: uuid.UUID | None
    source: str
    relation: str
    target: str
    quote: str
    confidence: float
    reason: str
    detail: str
    provider: str
    extractor_model: str
    created_at: datetime


def _row_to_document(row: dict[str, Any]) -> Document:
    return Document(
        id=str(row["id"]),
        title=row["title"],
        doc_type=row["doc_type"],
        source_uri=row["source_uri"],
        sensitivity=row["sensitivity"],
        authored_at=row["authored_at"],
        ingested_at=row["ingested_at"],
        # `.get`, not `[...]`: `intake_document`'s INSERT ... RETURNING names its columns
        # explicitly and predates these two. A KeyError there would fail an intake over a
        # field the caller never asked about.
        revision=row.get("revision", 1) or 1,
        superseded_by_id=str(row["superseded_by_id"]) if row.get("superseded_by_id") else None,
        extraction=row.get("extraction") or "done",
    )


def _row_to_quarantine(row: dict[str, Any]) -> QuarantineItem:
    return QuarantineItem(
        id=row["id"],
        workspace_id=row["workspace_id"],
        document_id=row["document_id"],
        chunk_id=row["chunk_id"],
        source=row["source"] or "",
        relation=row["relation"] or "",
        target=row["target"] or "",
        quote=row["quote"] or "",
        confidence=float(row["confidence"] or 0.0),
        reason=row["reason"],
        detail=row["detail"] or "",
        provider=row["provider"] or "",
        extractor_model=row["extractor_model"] or "",
        created_at=row["created_at"],
    )


def list_documents(
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int,
    doc_type: str | None = None,
    published_in_meeting: str | None = None,
) -> list[Document]:
    """Documents the caller may read, newest ingestion first.

    `clearance` is required. Documents above clearance are omitted in the SQL WHERE
    clause, leaving no trace in the response.

    **This surface ERASES, and that is a decision (ADR-018), not an oversight.** It is
    the browse view over everything filed: it claims to show what you may read, never
    that it shows everything the board holds. Nothing here is acted on as if it were
    complete, so there is no reader whom the silence misleads.

    A `withheld` count would be actively worse than useless here. `/documents` is a
    landing page, so the number would be recomputed on every load — a standing, freely
    refreshed measurement of how much confidential material the workspace holds,
    available to the lowest clearance in it. `version_chain` pays that cost because a
    stale revision read as current is a real harm; a browse list buys nothing with it.

    Do not "unify" this with `version_chain`'s count. They are on opposite sides of
    ADR-018 deliberately, and the table in that record is where a surface changes sides.
    """
    query = _DOCUMENT_SELECT + " WHERE d.sensitivity <= %s"
    params: list[Any] = [clearance, clearance]

    if doc_type is not None:
        query += " AND d.doc_type = %s"
        params.append(doc_type)

    # Only what the published packs of one meeting hold: its page names those and no others.
    if published_in_meeting is not None:
        query += (" AND d.id IN (SELECT i.document_id FROM board_pack_item i JOIN board_pack p ON p.id = i.board_pack_id"
                  " WHERE p.meeting_id = %s AND p.status = 'published')")
        params.append(uuid.UUID(str(published_in_meeting)))

    query += " ORDER BY d.ingested_at DESC, d.id"

    rows = store.read(workspace_id, (query, params))[0].fetchall()
    return [_row_to_document(r) for r in rows]


def page_documents(*, limit: int, after: str | None = None, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int) -> dict:
    """One page of `list_documents`, in its order. `total` counts what this reader may read; `next` is None at the end."""
    query = _DOCUMENT_SELECT + " WHERE d.sensitivity <= %s"
    params: list[Any] = [clearance, clearance]
    if after:
        added, last = paging.read_cursor(after, paging.moment, paging.record_id, error=DocumentPageValidationError)
        query += " AND (d.ingested_at < %s OR (d.ingested_at = %s AND d.id > %s))"
        params += [added, added, last]
    query += " ORDER BY d.ingested_at DESC, d.id LIMIT %s"
    found, counted = store.read(
        workspace_id,
        (query, [*params, limit + 1]),
        ("SELECT count(*) AS n FROM document WHERE sensitivity <= %s", (clearance,)),
    )
    rows = found.fetchall()
    more, rows = len(rows) > limit, rows[:limit]
    return {
        "items": [_row_to_document(r) for r in rows],
        "total": counted.fetchone()["n"],
        "next": f"{rows[-1]['ingested_at'].isoformat()}|{rows[-1]['id']}" if more else None,
    }


def get_document(
    document_id: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int,
) -> Document:
    """One document, or `DocumentNotFound` if absent or above clearance."""
    row = store.read(workspace_id, (
        _DOCUMENT_SELECT + " WHERE d.id = %s AND d.sensitivity <= %s",
        (clearance, uuid.UUID(str(document_id)), clearance),
    ))[0].fetchone()

    if row is None:
        raise DocumentNotFound(str(document_id))
    return _row_to_document(row)


def read_text(document_id: str, *, workspace_id: str, clearance: int) -> str:
    """A document's own words, or `DocumentNotFound` if absent or above clearance.

    One passage above the caller's clearance refuses all of it: the text is a single
    string, and cutting a hole in it would show where the withheld part stands.
    """
    row = store.read(workspace_id, (
        """
            SELECT raw_text FROM document d
             WHERE d.id = %(id)s AND d.sensitivity <= %(c)s
               AND NOT EXISTS (SELECT 1 FROM chunk c
                                WHERE c.document_id = d.id AND c.sensitivity > %(c)s)
            """,
        {"id": uuid.UUID(str(document_id)), "c": clearance},
    ))[0].fetchone()
    if row is None:
        raise DocumentNotFound(str(document_id))
    return row["raw_text"]


def intake_document(
    *,
    title: str,
    doc_type: str,
    raw_text: str,
    sensitivity: int,
    author_clearance: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    author_principal_id: str | None = None,
    source_uri: str | None = None,
    schedule: Callable[..., Any] | None = None,
    alongside: Callable[[psycopg.Connection, uuid.UUID], None] | None = None,
) -> Document:
    """Intake a source document into tenant memory.

    Validation → dedup → chunking → embeddings → Postgres rows and audit → Neo4j bridge →
    Postgres commit → verified extraction, in that order.

    **The graph is written before Postgres commits, and that ordering is deliberate**
    (`AGENTS.md` invariant 7). It is safe here for the same reason it is safe in
    `store.approve()`: the write is idempotent, because `MERGE` is idempotent *and* the
    ids are derived rather than random. A crash between the two stores leaves bridge
    nodes that the next attempt MERGEs onto rather than duplicating. The compensating
    delete below is a fast path that spares the retry, not the thing correctness rests
    on.

    The document row is inserted first, uncommitted, because its unique content hash is the
    lock: of two people filing the same text at once, the second waits there and is refused
    before it can write its own sensitivity onto the first one's graph nodes.

    Extraction happens last and holds **no** connection while it runs.

    `alongside(conn, document_id)` writes in the transaction that commits the document, so
    neither exists without the other. Meeting notes store their consent record this way.
    """
    if not title or not title.strip():
        raise DocumentError("Document title cannot be empty.")
    if sensitivity not in ACCEPTED_SENSITIVITIES:
        raise InvalidSensitivityError(f"Invalid sensitivity: {sensitivity}. Must be 0, 1, 2, or 3.")
    # Enforced here rather than at the API boundary so it holds for every caller, not
    # only the HTTP one. The read paths have always filtered on clearance; until #143
    # this write path consulted it nowhere, so a clearance-1 principal could file a
    # confidential document and then be unable to read back what they had just created.
    if sensitivity > author_clearance:
        raise SensitivityAboveClearanceError(
            f"Sensitivity {sensitivity} is above your clearance ({author_clearance}). "
            f"You may file at level {author_clearance} or below."
        )

    clean_text = raw_text.strip()
    if not clean_text:
        raise DocumentError("Document text cannot be empty.")

    ws_uuid = uuid.UUID(str(workspace_id))
    hash_val = hashlib.sha256(clean_text.encode("utf-8")).hexdigest()

    # Pre-check deduplication in the workspace.
    #
    # **There is deliberately no clearance predicate here, and it is not an oversight
    # (#147, ADR-016).** A caller at any clearance who submits content already filed in
    # this workspace is told so, even when the existing document sits above their
    # clearance.
    #
    # That is a one-bit existence hint, and it was accepted rather than closed because
    # the alternatives are worse:
    #
    #   * Adding `AND sensitivity <= %s` does not close it. The pre-check then passes,
    #     the INSERT hits `uq_document_workspace_content_hash`, and the handler below
    #     raises the identical `DuplicateDocumentError` — after burning an embedding
    #     round-trip and a Neo4j write on the way. The oracle is a property of
    #     content-addressed dedup, not of where the predicate sits.
    #   * Answering as though the ingest succeeded returns a 201 for a document that
    #     does not exist, which every client that trusts the response would display.
    #   * Filing a second row at the caller's level means dropping the per-workspace
    #     hash uniqueness `0022` established, and the same text in the corpus twice.
    #
    # The disclosure is bounded by what triggering it costs: the caller must submit the
    # exact bytes, so they already hold the entire content. They learn one bit about
    # their own workspace and nothing about the document.
    #
    # **Accepted is not the same as ignored: it is made visible instead.** Every
    # duplicate refusal is audited — including the ones the caller could have read, so
    # that the presence of an audit row is not itself the disclosure (ADR-016). Probing
    # this oracle therefore leaves a trail, which is the control that replaces the
    # closure we could not have.
    #
    # **The error must never name the matched document.** `existing["id"]` is in scope
    # here and is deliberately discarded — returning it would turn a content-existence
    # hint into a title disclosure, which is the first item in P4's exit criterion.
    # Cross-workspace is prevented twice over, by the predicate below and by RLS.
    with store.pg(str(ws_uuid)) as check_conn:
        existing = check_conn.execute(
            "SELECT id, sensitivity FROM document WHERE workspace_id = %s AND content_hash = %s",
            (ws_uuid, hash_val),
        ).fetchone()
    if existing:  # after the connection is given back: recording it takes one of its own
        _record_duplicate_refusal(
            workspace_id=ws_uuid,
            existing_id=existing["id"],
            existing_sensitivity=existing["sensitivity"],
            actor_principal_id=author_principal_id,
            author_clearance=author_clearance,
            content_hash=hash_val,
        )
        raise DuplicateDocumentError(
            f"Document with content hash '{hash_val}' already exists in this workspace"
        )

    # Chunk text preserving exact character offsets.
    chunks = ingest.add_context(_chunk(clean_text), title=title, doc_type=doc_type.strip().lower(), text=clean_text)

    # No try/except here on purpose. `llm.embed` is the provider boundary and already
    # raises `EmbeddingProviderError` for every way a backend can fail; re-wrapping a
    # bare `Exception` at this call site would relabel a `TypeError` in our own code as
    # "provider unreachable", which sends an operator to check a service that is up.
    embeddings: list[list[float]] = (
        llm.embed([c.indexed for c in chunks], input_type="document") if chunks else []
    )

    doc_uuid = _document_id(ws_uuid, hash_val)
    chunk_ids = [_chunk_id(ws_uuid, hash_val, c.ordinal) for c in chunks]

    neo_driver = None
    try:
        if chunks:
            try:
                neo_driver = store.neo(wait=2.0)
            except Exception as exc:
                raise graph.GraphStoreError(_NO_GRAPH) from exc

        try:
            with store.pg(str(ws_uuid)) as conn:
                row = conn.execute(
                    """
                    INSERT INTO document (id, workspace_id, title, doc_type, source_uri, raw_text,
                                          content_hash, sensitivity, authored_by, metadata)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id, title, doc_type, source_uri, sensitivity, authored_at, ingested_at,
                              metadata->>'extraction' AS extraction
                    """,
                    (
                        doc_uuid,
                        ws_uuid,
                        title.strip(),
                        doc_type.strip().lower(),
                        source_uri.strip() if source_uri else None,
                        clean_text,
                        hash_val,
                        sensitivity,
                        uuid.UUID(str(author_principal_id)) if author_principal_id else None,
                        json.dumps({
                            "intake_source": "meridian_p4_intake",
                            "extraction": "pending" if chunks else "done",
                        }),
                    ),
                ).fetchone()

                # Insert chunks with the derived chunk UUIDs
                for c, cid, vector in zip(chunks, chunk_ids, embeddings, strict=True):
                    conn.execute(
                        """
                        INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char,
                                           sensitivity, embedding, context)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (cid, ws_uuid, doc_uuid, c.ordinal, c.text, c.start_char, c.end_char, sensitivity, vector, c.context),
                    )

                # Record structured audit event
                audit.record_audit_event(
                    conn,
                    aggregate_type="document",
                    aggregate_id=doc_uuid,
                    action="created",
                    actor_principal_id=author_principal_id,
                    payload={
                        "title": title.strip(),
                        "doc_type": doc_type.strip().lower(),
                        "sensitivity": sensitivity,
                        "content_hash": hash_val,
                        "chunks_count": len(chunks),
                    },
                    workspace_id=str(ws_uuid),
                )
                if alongside is not None:
                    alongside(conn, doc_uuid)
                if chunks:
                    try:
                        _bridge_chunk_nodes(
                            neo_driver,
                            doc_uuid=doc_uuid,
                            chunk_ids=chunk_ids,
                            chunks=chunks,
                            sensitivity=sensitivity,
                            workspace_id=ws_uuid,
                        )
                    except Exception as exc:
                        # Before the rollback, which releases the hash lock: after it, these
                        # nodes may belong to the next intake of the same text.
                        _try_unbridge(neo_driver, chunk_ids, ws_uuid)
                        raise graph.GraphStoreError(_NO_GRAPH) from exc
        except psycopg.errors.UniqueViolation as exc:
            # No unbridge here (#249 finding 8): the nodes belong to the winning intake, and
            # this one was refused before it reached the graph.
            #
            # The race: another intake committed the same content between the pre-check
            # and this INSERT. The caller receives the identical 409, so they learn the
            # identical fact — auditing only the pre-check path would leave a hole in
            # the trail exactly where concurrency put it. Re-queried rather than assumed,
            # because the row that won the race is the one this refusal is about.
            _audit_race_refusal(
                workspace_id=ws_uuid,
                content_hash=hash_val,
                actor_principal_id=author_principal_id,
                author_clearance=author_clearance,
            )
            raise DuplicateDocumentError(
                f"Document with content hash '{hash_val}' already exists in this workspace"
            ) from exc
    finally:
        # `store.neo()` builds a fresh driver — and therefore a fresh connection pool —
        # on every call. The CLI is one-shot and never had to care; this is a request
        # path, so without this every intake leaks one.
        if neo_driver is not None:
            neo_driver.close()

    # Extraction runs after the commit. An HTTP caller passes `schedule` (FastAPI's
    # `BackgroundTasks.add_task`) so the response does not wait out up to 300s per chunk
    # of model calls (#249 finding 9); every other caller extracts inline, as before.
    if chunks:
        if schedule is not None:
            schedule(_extract_and_record, doc_uuid, chunk_ids, chunks, ws_uuid)
        else:
            _extract_and_record(doc_uuid, chunk_ids, chunks, ws_uuid)

    return _row_to_document(row)


#: How many parts the model reads at once, over all documents and notes together. Ollama's smaller plans
#: take three requests at a time: two leave one for a person who asks a question meanwhile.
READ_AT_ONCE = max(1, int(os.environ.get("MERIDIAN_READ_AT_ONCE") or 2))
#: One queue for all, first come first served. A semaphore is not: on Linux whoever gives a place back can take
#: it again at once, and a short note waited until a long document had ended.
_readers = ThreadPoolExecutor(READ_AT_ONCE, thread_name_prefix="read-part")


def read_parts(parts: list, read: Callable[[Any], Any]) -> list[tuple[Any, Any, Exception | None]]:
    """Each part with what `read` made of it, or why it could not. In the order given, whichever ends first.

    `read` runs on several threads: it calls the model, and touches no database and nothing shared.
    """
    def one(part: Any) -> tuple[Any, Any, Exception | None]:
        try:
            reading = _readers.submit(read, part)
        except RuntimeError as exc:
            # Not an `Exception`, or this part would be saved as failed. Still waiting, it is read at the next start.
            raise SystemExit("the server is stopping") from exc
        try:
            return part, reading.result(), None
        except Exception as exc:  # noqa: BLE001 - handed to the caller, not swallowed
            return part, None, exc

    # Queues only as many parts as can be read, not the whole document, or a short note would wait behind it.
    with ThreadPoolExecutor(READ_AT_ONCE) as queued:
        return list(queued.map(one, parts))


def _extract_and_record(doc_uuid: uuid.UUID, chunk_ids: list[uuid.UUID], chunks: list, ws_uuid: uuid.UUID) -> None:
    """Verified extraction for a committed document, holding no connection while it runs."""
    # Extract first, with no connection open, then write in one short transaction.
    # The previous shape called `extract.extract()` — a provider round trip with a 300s
    # timeout — *inside* an open transaction, once per chunk: a 20-chunk document could
    # hold a write transaction for an hour and a half. Worse, `queue_proposals` wrote
    # into that same transaction, so a failure on chunk 19 rolled back the 18 sets of
    # proposals already queued, and a bare `except: pass` then swallowed the fact that
    # anything had happened at all.
    #
    # That combination could discard rejected extractions, which `AGENTS.md` invariant 3
    # forbids outright: "Never discard a rejected extraction." A chunk whose extraction
    # *raises* is now recorded too — as a quarantine row with `_EXTRACTION_ERROR` and the
    # exception in `detail` — so "nothing was extracted here" is never silently
    # indistinguishable from "nothing was found here".
    stamp = extract.stamp()
    extracted: list[tuple[uuid.UUID, Any, Any]] = []
    failed: list[tuple[uuid.UUID, Any, Exception]] = []

    parts = list(zip(chunk_ids, chunks, strict=True))
    for (cid, c), verified, exc in read_parts(parts, lambda part: extract.extract(part[1].text)):
        if exc is None:
            extracted.append((cid, c, verified))
        else:  # recorded, not swallowed
            log.error("extraction failed for chunk %s of document %s", cid, doc_uuid, exc_info=exc)
            failed.append((cid, c, exc))

    try:
        with store.pg(str(ws_uuid)) as ext_conn:
            # Whoever flips the mark records the results, in the same transaction. A
            # restarted server may be extracting the same document as an older process.
            if ext_conn.execute(
                "UPDATE document SET metadata = metadata || %s::jsonb"
                " WHERE id = %s AND metadata @> %s::jsonb RETURNING id",
                (_finished([cid for cid, _, _ in failed]), doc_uuid, _PENDING),
            ).fetchone() is None:
                return
            for cid, c, verified in extracted:
                store.queue_proposals(
                    ext_conn,
                    document_id=doc_uuid,
                    chunk_id=cid,
                    chunk_start=c.start_char,
                    chunk_text=c.text,
                    verified=verified,
                    stamp=stamp,
                    workspace_id=str(ws_uuid),
                )
            for cid, c, exc in failed:
                _record_extraction_error(
                    ext_conn,
                    document_id=doc_uuid,
                    chunk_id=cid,
                    chunk_text=c.text,
                    exc=exc,
                    stamp=stamp,
                    workspace_id=ws_uuid,
                )
    except Exception:
        # The document and its chunks are committed and correct; the proposal queue
        # is not. Logged with the exception rather than passed, so a systematically
        # empty queue is visible instead of looking like a corpus with nothing in it.
        log.exception(
            "failed to record extraction results for document %s; the document is "
            "committed but its proposals and quarantine rows are not",
            doc_uuid,
        )
        try:
            with store.pg(str(ws_uuid)) as conn:
                conn.execute(
                    "UPDATE document SET metadata = metadata || %s::jsonb WHERE id = %s AND metadata @> %s::jsonb",
                    (_finished(chunk_ids), doc_uuid, _PENDING),
                )
        except Exception:  # noqa: BLE001 - the database is down; the next start reads it again
            log.exception("could not mark document %s as failed", doc_uuid)


def resume_extractions() -> int:
    """Extract documents whose background job was lost to a restart. Returns how many.

    Runs once at startup, across every workspace, so the search uses the admin connection:
    the runtime role can only see one workspace at a time. Everything after it is scoped
    to the document's own workspace, as at intake.
    """
    with psycopg.connect(settings().postgres_dsn) as admin:
        waiting = admin.execute(
            "SELECT id, workspace_id FROM document WHERE metadata @> %s::jsonb ORDER BY ingested_at",
            (_PENDING,),
        ).fetchall()
    for doc_uuid, ws_uuid in waiting:
        try:
            with store.pg(str(ws_uuid)) as conn:
                unread = _unread_chunks(conn, doc_uuid)
            _extract_and_record(doc_uuid, *unread, ws_uuid)
        except Exception:  # noqa: BLE001 - it still waits, for the next start; those behind it need not
            log.exception("could not resume document %s", doc_uuid)
    return len(waiting)


def _unread_chunks(conn: psycopg.Connection, doc_uuid: uuid.UUID) -> tuple[list[uuid.UUID], list]:
    """The parts still to read: those that failed last time, or all of them the first time."""
    rows = conn.execute(
        """
        SELECT c.id, c.ordinal, c.text, c.start_char, c.end_char
          FROM chunk c JOIN document d ON d.id = c.document_id
         WHERE d.id = %s
           AND (NOT d.metadata ? 'unread' OR d.metadata->'unread' ? c.id::text)
         ORDER BY c.ordinal
        """,
        (doc_uuid,),
    ).fetchall()
    chunks = [ingest.Chunk(r["ordinal"], r["text"], r["start_char"], r["end_char"]) for r in rows]
    return [r["id"] for r in rows], chunks


def retry_extraction(
    document_id: str,
    *,
    clearance: int,
    workspace_id: str,
    actor_principal_id: str,
    schedule: Callable[..., Any] | None = None,
) -> None:
    """Read again the parts of a document the model could not read. What it found stays."""
    doc_uuid = uuid.UUID(str(document_id))
    with store.pg(workspace_id) as conn:
        row = conn.execute(
            "SELECT metadata->>'extraction' AS extraction FROM document"
            " WHERE id = %s AND sensitivity <= %s FOR UPDATE",
            (doc_uuid, clearance),
        ).fetchone()
        if row is None:
            raise DocumentNotFound(str(document_id))
        if row["extraction"] != "failed":
            raise DocumentLockedError("There is nothing left to read in this document, or it is being read now.")
        unread = _unread_chunks(conn, doc_uuid)
        conn.execute("UPDATE document SET metadata = metadata || %s::jsonb WHERE id = %s", (_PENDING, doc_uuid))
        audit.record_audit_event(
            conn,
            aggregate_type="document",
            aggregate_id=doc_uuid,
            action="status_changed",
            actor_principal_id=actor_principal_id,
            payload={"from_extraction": "failed", "to_extraction": "pending", "parts": len(unread[0])},
            workspace_id=workspace_id,
        )
    run = schedule or (lambda fn, *args: fn(*args))
    run(_extract_and_record, doc_uuid, *unread, uuid.UUID(str(workspace_id)))


def _bridge_chunk_nodes(
    driver,
    *,
    doc_uuid: uuid.UUID,
    chunk_ids: list[uuid.UUID],
    chunks: list,
    sensitivity: int,
    workspace_id: uuid.UUID,
) -> None:
    """Write the `(:Chunk)` bridge nodes for this document.

    Lives here rather than in `store.py` because it contains no Cypher of its own — it
    is a loop over the already-public `store.upsert_chunk_node`, so nothing about it
    needs the frozen core or the gateway. It is also not called `..._batch`: it opens one
    session per node, and a name that promises batching the implementation does not do is
    worse than no name at all. Making it a true `UNWIND` batch means a new gateway method,
    which is worth doing when the node count justifies it and not before.
    """
    for cid, c in zip(chunk_ids, chunks, strict=True):
        store.upsert_chunk_node(
            driver,
            chunk_id=cid,
            document_id=doc_uuid,
            ordinal=c.ordinal,
            sensitivity=sensitivity,
            workspace_id=str(workspace_id),
        )


def _try_unbridge(driver, chunk_ids: list[uuid.UUID], workspace_id: uuid.UUID) -> None:
    """Best-effort removal of bridge nodes after a failed bridge.

    **Guarded, and deliberately so.** If this raises, its exception would replace the one
    that actually explains the failure — and the likeliest cause of the bridge failing is a
    Neo4j outage that will take this down too, so the failure you would most want
    to read is exactly the one that would be masked. The original propagates; this one is
    logged.

    Correctness does not rest on this succeeding. The ids are derived (`_chunk_id`), so a
    retry MERGEs onto the same nodes rather than orphaning a second set. This only spares
    the retry the work.
    """
    if driver is None or not chunk_ids:
        return
    try:
        gateway = graph.GraphGateway(driver)
        ctx = graph.GraphContext(workspace_id=str(workspace_id))
        gateway.delete_chunk_nodes(ctx, list(chunk_ids))
    except Exception:  # noqa: BLE001 — must never mask the original failure
        log.exception(
            "compensating delete of %d chunk node(s) failed; they will be reclaimed by "
            "MERGE on the next intake of the same document",
            len(chunk_ids),
        )


def _record_extraction_error(
    conn: psycopg.Connection,
    *,
    document_id: uuid.UUID,
    chunk_id: uuid.UUID,
    chunk_text: str,
    exc: Exception,
    stamp: dict[str, str],
    workspace_id: uuid.UUID,
) -> None:
    """Quarantine a chunk whose extraction raised, rather than losing it.

    `source`, `relation`, `target` and `quote` are left NULL because no edge was ever
    emitted — this row says "extraction did not run to completion here", which is a
    different fact from "the verifier rejected this edge", and writing a synthetic edge
    to fill the columns would record a claim the model never made.
    """
    conn.execute(
        """
        INSERT INTO extraction_failure
            (workspace_id, document_id, chunk_id, reason, detail,
             provider, extractor_model, prompt_version, ontology_version, chunk_chars)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            workspace_id,
            document_id,
            chunk_id,
            _EXTRACTION_ERROR,
            f"{type(exc).__name__}: {exc}",
            stamp["provider"],
            stamp["extractor_model"],
            stamp["prompt_version"],
            stamp["ontology_version"],
            len(chunk_text),
        ),
    )



def _record_duplicate_refusal(
    *,
    workspace_id: uuid.UUID,
    existing_id: uuid.UUID,
    existing_sensitivity: int,
    actor_principal_id: str | None,
    author_clearance: int,
    content_hash: str,
) -> None:
    """Record that intake refused a submission as a duplicate (ADR-016).

    The dedup pre-check is an existence oracle: submitting content already filed above
    your clearance returns 409, which tells you the workspace holds it. That cannot be
    closed cheaply — the alternatives are in the ADR — so it is accepted and made
    **detectable** instead. This is the trail.

    **Every refusal is recorded, not only the ones the actor could not read.** If only
    the hidden collisions produced a row, the presence of a row would itself be the
    disclosure, and the audit trail would become a second copy of the oracle for whoever
    can read it. `actor_could_read` carries the distinction in the payload instead.

    Written on its own connection, deliberately. `record_audit_event`'s contract is that
    it runs inside the mutating transaction so the two roll back together — but here
    there is no mutation to be atomic with. The intake is refused; the only thing to
    persist is that it was attempted.

    Failure to audit must not convert a 409 into a 500: the caller's answer is correct
    either way, and losing the trail is worse reported than raised. `AGENTS.md` invariant
    3's discipline applies — logged with the exception, never silently passed.

    **Depends on D7.** `aggregate_id` is the existing document's id, which is the correct
    aggregate for this event and is also the identifier the oracle would disclose. There
    is no audit read endpoint today. If one is built, it must be clearance-aware or this
    row hands back exactly what the refusal withheld.
    """
    actor_could_read = existing_sensitivity <= author_clearance
    try:
        with store.pg(str(workspace_id)) as conn:
            audit.record_audit_event(
                conn,
                aggregate_type="document",
                aggregate_id=existing_id,
                action="intake_duplicate_refused",
                actor_principal_id=actor_principal_id,
                payload={
                    "content_hash": content_hash,
                    "actor_clearance": author_clearance,
                    "actor_could_read": actor_could_read,
                },
                workspace_id=str(workspace_id),
            )
    except Exception:  # noqa: BLE001 — a lost trail must not become a 500
        log.exception(
            "failed to audit a refused duplicate intake in workspace %s "
            "(content_hash=%s); the refusal itself is unaffected",
            workspace_id,
            content_hash,
        )



def _audit_race_refusal(
    *,
    workspace_id: uuid.UUID,
    content_hash: str,
    actor_principal_id: str | None,
    author_clearance: int,
) -> None:
    """Audit a duplicate refusal that came from the unique index rather than the pre-check.

    Separate from `_record_duplicate_refusal` only because the winning row's id and
    sensitivity are not in hand here — the INSERT failed, it did not return anything. One
    extra SELECT on the failure path is cheap, and guessing would put a wrong
    `aggregate_id` in an append-only trail.

    Silent when the row cannot be found: by the time this runs the winner could have been
    deleted, and inventing an event for a document that is not there would be recording
    something that did not happen.
    """
    try:
        with store.pg(str(workspace_id)) as conn:
            row = conn.execute(
                "SELECT id, sensitivity FROM document WHERE workspace_id = %s AND content_hash = %s",
                (workspace_id, content_hash),
            ).fetchone()
    except Exception:  # noqa: BLE001 — see `_record_duplicate_refusal`
        log.exception("failed to look up the winning row for a raced duplicate intake")
        return

    if row is None:
        return

    _record_duplicate_refusal(
        workspace_id=workspace_id,
        existing_id=row["id"],
        existing_sensitivity=row["sensitivity"],
        actor_principal_id=actor_principal_id,
        author_clearance=author_clearance,
        content_hash=content_hash,
    )


_FAILURE = """ef.id, ef.workspace_id, ef.document_id, ef.chunk_id, ef.source, ef.relation, ef.target, ef.quote,
    ef.confidence, ef.reason, ef.detail, ef.provider, ef.extractor_model, ef.created_at"""
# A passage that could not be read, and then was: the row stays (never discarded), and there is nothing left to do about it.
_READABLE_FAILURES = """
    FROM extraction_failure ef
    JOIN document d ON d.id = ef.document_id AND d.workspace_id = ef.workspace_id
   WHERE ef.workspace_id = %s AND d.sensitivity <= %s
     AND NOT (ef.reason = 'extraction_error' AND CASE WHEN ef.prompt_version LIKE 'notes%%'
              THEN EXISTS (SELECT 1 FROM meeting_note n WHERE n.document_id = d.id AND n.workspace_id = d.workspace_id AND n.status = 'done')
              ELSE d.metadata->>'extraction' = 'done' END)"""


def list_quarantine(
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int,
    document_id: str | None = None,
) -> list[QuarantineItem]:
    """Quarantined extractions the caller may see, newest first.

    **`clearance` is required, for the same reason it is required on `list_documents`.**
    A quarantine row carries `quote` — text the model lifted while reading a chunk — plus
    `source`/`relation`/`target`, which are graph facts, and `document_id`, which is the
    existence of a document. Returning those unfiltered would let an investor-clearance
    caller read material derived from a board-confidential document, which is `rules.md`
    §2 ("withheld sources are disclosed as a count only — never their content, title, or
    existence beyond that count") and P4's own exit criterion ("restricted titles, text,
    quotes, graph facts, and hints cannot leak").

    The filter is an **INNER JOIN**, so a row whose `document_id` is NULL is excluded
    rather than shown. That is the fail-closed reading: a row that cannot be attributed
    to a document cannot be shown to be safe, and every row this module writes has a
    document. RLS already scopes the workspace; this scopes the clearance *within* it.

    **This surface ERASES rather than counting (ADR-018).** Quarantine is the browse
    view over refused extractions — evidence that the accepted facts were checked. It
    claims no completeness, and nobody prepares for a meeting from it.

    The count would also be a sharper disclosure here than on a document list, not a
    softer one. A quarantine row is *per rejected extraction*, so the number moves with
    how much was pulled out of a confidential document rather than with how many such
    documents exist — a coarse read on the volume and richness of material above the
    caller. Erasure is the cheaper answer and costs a reader nothing.
    """
    ws_uuid = uuid.UUID(str(workspace_id))

    query, params = f"SELECT {_FAILURE} {_READABLE_FAILURES}", [ws_uuid, clearance]
    if document_id is not None:
        query += " AND ef.document_id = %s"
        params.append(uuid.UUID(str(document_id)))
    rows = store.read(str(ws_uuid), (query + " ORDER BY ef.created_at DESC, ef.id", params))[0].fetchall()

    return [_row_to_quarantine(r) for r in rows]


def page_quarantine(*, limit: int, after: str | None = None, workspace_id: str = DEFAULT_WORKSPACE_ID, clearance: int) -> dict:
    """One page of `list_quarantine`, in its order. `total` counts only what this reader may see, so it tells nothing of the rest (ADR-018)."""
    ws_uuid = uuid.UUID(str(workspace_id))
    query, params = f"SELECT {_FAILURE}, d.title AS document_title {_READABLE_FAILURES}", [ws_uuid, clearance]
    if after:
        made, last = paging.read_cursor(after, paging.moment, paging.record_id, error=DocumentPageValidationError)
        query += " AND (ef.created_at < %s OR (ef.created_at = %s AND ef.id > %s))"
        params += [made, made, last]
    found, counted = store.read(
        str(ws_uuid),
        (query + " ORDER BY ef.created_at DESC, ef.id LIMIT %s", [*params, limit + 1]),
        (f"SELECT count(*) AS n {_READABLE_FAILURES}", (ws_uuid, clearance)),
    )
    rows = found.fetchall()
    more, rows = len(rows) > limit, rows[:limit]
    return {
        "items": [{**asdict(_row_to_quarantine(r)), "document_title": r["document_title"]} for r in rows],
        "total": counted.fetchone()["n"],
        "next": f"{rows[-1]['created_at'].isoformat()}|{rows[-1]['id']}" if more else None,
    }



# ---------------------------------------------------------------------------
# Versions — a document is corrected by supersession, never by mutation (ADR-017)
# ---------------------------------------------------------------------------

#: How far `version_chain` will walk before refusing to continue.
#:
#: Cycles are structurally impossible today: `supersede_document` always creates its
#: successor, so a successor can never already be an ancestor, and `0023` forbids the
#: one-step case outright. This bound is not a fix for a bug that exists — it is what
#: keeps a *future* caller that supersedes with an existing document from turning a read
#: into a hung request. An unbounded walk over a cycle does not error; it holds a
#: connection until something else times out, which is the worst way to find out.
MAX_CHAIN = 100


@dataclass(frozen=True)
class DocumentChain:
    """One document's revision history, as this caller is permitted to see it."""

    #: Readable revisions, oldest first. May have gaps — see `version_chain`.
    revisions: list[Document]
    #: How many revisions in this chain the caller may not see. The whole disclosure.
    withheld: int
    #: The current revision's id, or None when the current revision is withheld.
    current_id: str | None


def supersede_document(
    old_document_id: str,
    *,
    title: str,
    doc_type: str,
    raw_text: str,
    sensitivity: int,
    author_clearance: int,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    author_principal_id: str | None = None,
    source_uri: str | None = None,
    schedule: Callable[..., Any] | None = None,
    alongside: Callable[[psycopg.Connection, uuid.UUID], None] | None = None,
) -> tuple[Document, Document]:
    """File a corrected revision of an existing document. Returns `(new, old)`.

    Returns in the same order as `supersede_decision` and `supersede_pack` — the new
    object first, because it is the one the caller asked to create.

    The new revision is created by **calling `intake_document`**, not by reimplementing
    it. Chunking, embeddings, the Neo4j bridge, the derived ids and verified extraction
    are the substance of intake and there is exactly one correct way to do them; a
    parallel copy here would be the second, and the two would agree only until one was
    edited.

    **The old document is not mutated in any other way.** Its text, its chunks and the
    graph facts extracted from it stay exactly as they were. That is the point: a board
    that can rewrite its own record has no record. The correction is a new document, and
    the link is what makes the pair legible.
    """
    ws_uuid = uuid.UUID(str(workspace_id))
    old_uuid = uuid.UUID(str(old_document_id))

    # --- Refusals, in this order and for this reason ---------------------------
    #
    # Readability first. Every check below this line discloses something about the old
    # document — its sensitivity, or the fact it has already been superseded — so a
    # caller who may not read it must be turned away before any of them run.
    with store.pg(str(ws_uuid)) as conn:
        old_row = conn.execute(
            """
            SELECT id, sensitivity, revision, superseded_by_id, title, doc_type
              FROM document
             WHERE id = %s AND sensitivity <= %s
            """,
            (old_uuid, author_clearance),
        ).fetchone()

    if old_row is None:
        # 404, not 403, and identical to `get_document`'s answer for a document above
        # clearance. Distinguishing "no such document" from "not yours to read" here
        # would make supersede an existence oracle for confidential documents — the
        # first item in P4's exit criterion, reintroduced on a write path.
        raise DocumentNotFound(str(old_document_id))

    if old_row["superseded_by_id"] is not None:
        # Deliberately does NOT name the successor. The caller can read the old document,
        # but the successor may sit above their clearance (sensitivity may rise across a
        # chain), and an id in an error message is a disclosure the read paths would have
        # refused. They can call `version_chain`, which applies the clearance filter.
        raise DocumentAlreadySupersededError(
            f"Document {old_document_id} has already been superseded. "
            "Read its version chain and supersede the current revision instead."
        )

    # Notes carry a consent record and suggestions, which only `notes.correct_notes` takes along.
    if old_row["doc_type"] == "meeting_notes" and alongside is None:
        raise DocumentLockedError("These are meeting notes. Correct them where the notes are listed.")

    if sensitivity < old_row["sensitivity"]:
        raise SensitivityDowngradeError(
            f"Sensitivity {sensitivity} is below the document being revised "
            f"({old_row['sensitivity']}). A revision may raise a document's sensitivity "
            f"but never lower it; file at level {old_row['sensitivity']} or above."
        )

    new_revision = old_row["revision"] + 1

    # Runs in the transaction that commits the new revision, so a revision that loses the
    # race is not filed at all. It used to be filed first and linked afterwards, which left
    # the loser's text in memory, unlinked, and refused as a duplicate when filed again.
    def link(conn: psycopg.Connection, new_uuid: uuid.UUID) -> None:
        # `AND superseded_by_id IS NULL` is the concurrency guard, and it is in the WHERE
        # clause rather than in a re-read above it. Two callers superseding the same
        # document at once both pass the check at the top; only one can pass this.
        linked = conn.execute(
            """
            UPDATE document
               SET superseded_by_id = %s
             WHERE id = %s AND superseded_by_id IS NULL AND sensitivity <= %s
            RETURNING id
            """,
            (new_uuid, old_uuid, sensitivity),
        ).fetchone()

        if linked is None:
            raise DocumentAlreadySupersededError(
                f"Document {old_document_id} was superseded or closed further by someone else while this "
                "revision was being filed, so it was not filed. Open the document again and start from there."
            )

        conn.execute(
            "UPDATE document SET revision = %s WHERE id = %s",
            (new_revision, new_uuid),
        )

        # BOTH sensitivities are recorded, not just the new one. "Was anything
        # declassified?" is a question an auditor will eventually ask, and a payload
        # holding only the resulting level cannot answer it — you would have to join
        # back to a document that may itself have been superseded since.
        audit.record_audit_event(
            conn,
            aggregate_type="document",
            aggregate_id=old_uuid,
            action="superseded",
            actor_principal_id=author_principal_id,
            payload={
                "old_document_id": str(old_uuid),
                "new_document_id": str(new_uuid),
                "revision": new_revision,
                "old_sensitivity": old_row["sensitivity"],
                "new_sensitivity": sensitivity,
            },
            workspace_id=str(ws_uuid),
        )
        if alongside:
            alongside(conn, new_uuid)

    # The ceiling, the accepted-range check and the empty-text checks are NOT repeated
    # here. `intake_document` owns them, this calls it, and a second copy of a security
    # check is a second copy to forget to update — #143 changed that rule once already.
    new_doc = intake_document(
        title=title,
        doc_type=doc_type,
        raw_text=raw_text,
        sensitivity=sensitivity,
        author_clearance=author_clearance,
        workspace_id=str(ws_uuid),
        author_principal_id=author_principal_id,
        source_uri=source_uri,
        schedule=schedule,
        alongside=link,
    )

    updated_old = get_document(
        str(old_uuid), workspace_id=str(ws_uuid), clearance=author_clearance
    )
    current_new = get_document(
        new_doc.id, workspace_id=str(ws_uuid), clearance=author_clearance
    )
    return current_new, updated_old


@dataclass(frozen=True)
class WrittenFrom:
    """A record a person made from a document, which keeps a level of its own."""

    kind: str
    id: str
    title: str


@dataclass(frozen=True)
class LevelHistory:
    #: Who raised the level, when, from what and why. Oldest first.
    raised: list[corrections.Correction]
    #: What more people can read than the document itself. Its words may repeat what was closed.
    written_from: list[WrittenFrom]
    #: How many more of those are above this reader.
    withheld: int


def raise_level(
    document_id: str,
    sensitivity: int,
    reason: str,
    *,
    author_clearance: int,
    workspace_id: str,
    actor_principal_id: str,
) -> Document:
    """Close a document to more people. Founders and admins only, with a reason, and never the other way.

    Its passages close with it, in both stores, and so do the facts they prove, which have no level of their
    own. So does every newer version below the new level, because a version is never more open than the one it
    replaced. Older versions stay as they are: raising the oldest closes them all. What people wrote from it
    keeps its own level, and `level_history` names it.

    The graph goes first. If the second step fails the graph is the stricter of the two, and trying again
    finishes it.
    """
    from meridian.workspaces import assert_approver

    doc_uuid = uuid.UUID(str(document_id))
    if not reason or not reason.strip():
        raise DocumentPageValidationError("Say why it is closed to more people.")
    if sensitivity not in ACCEPTED_SENSITIVITIES:
        raise InvalidSensitivityError(f"Invalid sensitivity: {sensitivity}. Must be 0, 1, 2, or 3.")
    if sensitivity > author_clearance:
        raise SensitivityAboveClearanceError(
            f"Sensitivity {sensitivity} is above your clearance ({author_clearance}), so you could not read it any more."
        )

    try:
        with store.neo(wait=2.0) as driver, store.pg(workspace_id) as conn:
            assert_approver(conn, actor_principal_id, workspace_id, "close a document to more people")
            closing, following = [], doc_uuid
            # One lock at a time along the chain, so that a version being added right now is waited for, and closed too.
            while following is not None and len(closing) < MAX_CHAIN:
                row = conn.execute(
                    "SELECT id, sensitivity, superseded_by_id FROM document WHERE id = %s FOR UPDATE", (following,)
                ).fetchone()
                if following == doc_uuid:
                    if row is None or row["sensitivity"] > author_clearance:
                        raise DocumentNotFound(str(document_id))
                    if row["sensitivity"] >= sensitivity:
                        raise SensitivityDowngradeError(
                            "A document can only be closed to more people, never opened. It is at this level or above it already."
                        )
                if row["sensitivity"] >= sensitivity:
                    break  # and so is every version after it
                closing.append(row)
                following = row["superseded_by_id"]
            ids = [row["id"] for row in closing]
            chunks = [c["id"] for c in conn.execute("SELECT id FROM chunk WHERE document_id = ANY(%s)", (ids,)).fetchall()]

            gateway, ctx = graph.GraphGateway(driver), graph.GraphContext(workspace_id=str(workspace_id))
            gateway.raise_chunk_level(ctx, chunks, sensitivity)
            conn.execute("UPDATE document SET sensitivity = %s WHERE id = ANY(%s)", (sensitivity, ids))
            conn.execute("UPDATE chunk SET sensitivity = %s WHERE id = ANY(%s) AND sensitivity < %s", (sensitivity, chunks, sensitivity))
            # A question about two names keeps the words of both passages, and a level of its own.
            pairs = conn.execute(
                "UPDATE entity_conflict SET sensitivity = %(s)s"
                " WHERE (chunk_id_a = ANY(%(c)s) OR chunk_id_b = ANY(%(c)s)) AND sensitivity < %(s)s RETURNING *",
                {"s": sensitivity, "c": chunks},
            ).fetchall()
            # Two names that were approved as one rest on one of the two passages. Resting on the open one, the link
            # would go on telling the name that only the closed one holds.
            for pair in pairs:
                a, b = ((pair["chunk_id_a"], pair["quote_a"]), (pair["chunk_id_b"], pair["quote_b"]))
                for (closed, quote), (other, _) in ((a, b), (b, a)):
                    if pair["status"] == "approved" and closed in chunks and other is not None and other not in chunks:
                        gateway.move_alias(
                            ctx, pair["name_a"], pair["name_b"],
                            from_chunk=str(other), to_chunk=str(closed), quote=quote or "",
                        )
            for row in closing:
                corrections.record(
                    conn, "document", row["id"],
                    corrections.differences(row, {"sensitivity": sensitivity}, ["sensitivity"]), reason,
                    actor_principal_id=actor_principal_id, workspace_id=workspace_id,
                )
                audit.record_audit_event(
                    conn, aggregate_type="document", aggregate_id=row["id"], action="updated",
                    actor_principal_id=actor_principal_id, workspace_id=workspace_id,
                    payload={"old_sensitivity": row["sensitivity"], "new_sensitivity": sensitivity},
                )
    except (DriverError, Neo4jError, OSError) as exc:
        raise graph.GraphStoreError("Institutional memory is not available right now, so closing did not finish. Try again later.") from exc
    return get_document(str(doc_uuid), workspace_id=workspace_id, clearance=author_clearance)


def level_history(document_id: str, *, workspace_id: str, clearance: int) -> LevelHistory:
    """How a document was closed further, and what was written from it. Only for whoever may still read it."""
    doc_uuid = uuid.UUID(str(document_id))
    history = corrections.history(
        workspace_id, "document", doc_uuid, clearance,
        "SELECT 1 FROM document WHERE id = %s AND sensitivity <= %s", (doc_uuid, clearance),
    )
    if history is None:
        raise DocumentNotFound(str(document_id))
    if not history.corrections:
        return LevelHistory(raised=[], written_from=[], withheld=0)
    rows = store.read(workspace_id, (
        """
        WITH RECURSIVE doc AS (  -- with the newer versions, which closed along with it
            SELECT id, sensitivity AS level, superseded_by_id FROM document WHERE id = %(d)s AND sensitivity <= %(c)s
            UNION
            SELECT n.id, n.sensitivity, n.superseded_by_id FROM document n JOIN doc ON n.id = doc.superseded_by_id
             WHERE n.sensitivity <= %(c)s
        ), approved AS (
            SELECT s.result_id AS id, doc.level
              FROM note_suggestion s JOIN meeting_note n ON n.id = s.note_id JOIN doc ON doc.id = n.document_id
             WHERE s.status = 'approved'
        )
        SELECT 'decision' AS kind, d.id::text, CASE WHEN d.sensitivity <= %(c)s THEN d.title END AS title
          FROM decision d
         WHERE EXISTS (SELECT 1 FROM approved a WHERE a.id = d.id AND d.sensitivity < a.level)
            OR EXISTS (SELECT 1 FROM decision_evidence e JOIN doc ON doc.id = e.document_id
                        WHERE e.decision_id = d.id AND e.removed_at IS NULL AND d.sensitivity < doc.level)
            OR EXISTS (SELECT 1 FROM decision_stance p JOIN approved a ON a.id = p.id
                        WHERE p.decision_id = d.id AND p.sensitivity < a.level)
        UNION ALL
        SELECT 'commitment', c.id::text, c.title FROM commitment c
         WHERE EXISTS (SELECT 1 FROM approved a WHERE a.id = c.id AND c.sensitivity < a.level)
         ORDER BY kind DESC, title
        """,
        {"d": doc_uuid, "c": clearance},
    ))[0].fetchall()
    readable = [WrittenFrom(**r) for r in rows if r["title"] is not None]
    return LevelHistory(raised=history.corrections, written_from=readable, withheld=len(rows) - len(readable))


def version_chain(
    document_id: str,
    *,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    clearance: int,
) -> DocumentChain:
    """Every revision of one document, filtered to what this caller may read.

    Raises `DocumentNotFound` if the caller cannot read the document they named — a
    chain read must not be a way around `get_document`'s clearance gate.

    ---------------------------------------------------------------------------
    WHY THE WALK PASSES THROUGH ROWS THE CALLER CANNOT SEE
    ---------------------------------------------------------------------------
    The walk filters on `workspace_id` (RLS does that) and NOT on sensitivity. The
    clearance filter is on the columns: of a revision above it the statement returns
    the level and nothing else, and Python counts it.

    That looks backwards, and it is the only shape that works. `rules.md` §2 requires
    withheld content to be disclosed **as a count**; a clearance-filtered walk cannot
    count what it never selected, and — worse — it would break the chain at the first
    withheld link and silently report the fragment before it as the whole history. A
    reader would be told a chain ends where their clearance ends.

    The document the caller named is the exception: the walk does not start unless they
    may read it. One statement, so the whole chain is read at one moment.

    ---------------------------------------------------------------------------
    WHAT THE DOWNGRADE REFUSAL BUYS HERE, FOR FREE
    ---------------------------------------------------------------------------
    `supersede_document` refuses a revision below its predecessor's sensitivity, so a
    chain's sensitivities are monotonically non-decreasing. The readable revisions are
    therefore always a **prefix** of the chain and the withheld ones a **suffix**: a
    caller can never see revision 3 while revision 2 is withheld from them, so the
    visible revision numbers have no gaps and disclose no position.

    That is a consequence, not an assumption, and the code below deliberately does not
    rely on it — it filters and counts rather than truncating at the first withheld row.
    If the downgrade rule is ever relaxed, gaps become representable and this function is
    still correct; only the `withheld > 0 iff current_id is None` equivalence would break.
    `tests/test_document_versions.py` pins the property so relaxing that rule fails a test
    rather than quietly changing what this function discloses.
    """
    ws_uuid = uuid.UUID(str(workspace_id))
    doc_uuid = uuid.UUID(str(document_id))

    # Back to the head: `superseded_by_id` points forward, so finding a predecessor is a reverse lookup,
    # served by `uq_document_superseded_by`. Then forward from there. Both stop after MAX_CHAIN steps.
    rows = store.read(str(ws_uuid), (
        f"""
        WITH RECURSIVE back AS (
            SELECT id, 0 AS steps FROM document WHERE id = %(document)s AND sensitivity <= %(clearance)s
            UNION ALL
            SELECT p.id, b.steps + 1 FROM back b
             CROSS JOIN LATERAL (SELECT id FROM document WHERE superseded_by_id = b.id OFFSET 0) p
             WHERE b.steps < %(max)s
        ), chain AS (
            (SELECT id, 1 AS place FROM back ORDER BY steps DESC LIMIT 1)
            UNION ALL
            SELECT n.id, c.place + 1 FROM chain c
             CROSS JOIN LATERAL (
                 SELECT superseded_by_id AS id FROM document WHERE id = c.id AND superseded_by_id IS NOT NULL OFFSET 0
             ) n
             WHERE c.place < %(max)s
        )
        SELECT d.level, r.*
          FROM chain c
         CROSS JOIN LATERAL (SELECT sensitivity AS level FROM document WHERE id = c.id OFFSET 0) d
          LEFT JOIN LATERAL (
              SELECT {_COLUMNS} FROM document WHERE id = c.id AND sensitivity <= %(clearance)s OFFSET 0
          ) r ON true
         ORDER BY c.place
        """,
        {"document": doc_uuid, "clearance": clearance, "max": MAX_CHAIN},
    ))[0].fetchall()
    if not rows:
        raise DocumentNotFound(str(document_id))
    if len(rows) >= MAX_CHAIN:
        raise DocumentError(
            f"Version chain for {document_id} exceeds {MAX_CHAIN} revisions; refusing to continue."
        )

    # Redact each readable revision's successor pointer against the chain in hand. No
    # second query is needed -- every successor of a row in this chain is also a row in
    # this chain, so whether it may be read is already known.
    #
    # `_DOCUMENT_SELECT` does the same job in SQL for `list_documents` and `get_document`.
    # Two implementations of one rule is a real cost, and the alternative was worse: this
    # walk cannot use that SELECT without losing the pointer it traverses on. The test that pins the rule asserts against the
    # raw response body on *both* surfaces, so a divergence fails rather than drifts.
    # A row with no `id` is above the caller's clearance: only its level came back.
    readable_ids = {str(r["id"]) for r in rows if r["id"] is not None}
    readable: list[Document] = []
    for row in rows:
        if row["id"] is None:
            continue
        if row["superseded_by_id"] and str(row["superseded_by_id"]) not in readable_ids:
            row = {**row, "superseded_by_id": None}
        readable.append(_row_to_document(row))

    withheld = len(rows) - len(readable)

    # The current revision is the last link in the chain — the one nothing supersedes.
    #
    # `None` when it is withheld, rather than falling back to the newest READABLE
    # revision. That fallback is the inversion of this whole feature: it would mark a
    # superseded document as current, which is worse than saying nothing, because the
    # reader would act on a document the board has already corrected and would have no
    # signal that they were doing so. The withheld count is the signal.
    current_id: str | None = None
    if rows[-1]["level"] <= clearance:
        current_id = str(rows[-1]["id"])

    return DocumentChain(revisions=readable, withheld=withheld, current_id=current_id)
