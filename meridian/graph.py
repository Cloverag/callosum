"""The institutional-memory graph as one caller may read it (P6, #100).

Neo4j decides what is readable (`GraphGateway.readable_graph`). Postgres then names the
source documents under the same clearance, and a fact whose source it will not name is
withheld too, so the two stores can only narrow each other.

**Why this counts instead of erasing (ADR-018).** The memory page reads as the record: a
missing OPPOSED edge says "nobody opposed this", and a founder will act on that. So it
says how many entities and how many relationships are missing, and nothing else about
them. An unattributable fact is counted the same way as a restricted one.

**Superseded documents.** Retrieval does not exclude them, and neither does this: their
approved facts stay, so the graph and the assistant answer from the same record.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache

from neo4j import Driver
from neo4j.exceptions import DriverError, Neo4jError

from callosum import graph, store
from meridian.tenancy import require_workspace

#: What one response may hold; the best-connected entities are kept. The page lays the
#: graph out in the browser, and its layered layout slows sharply past this many edges.
MAX_ENTITIES = 300
MAX_RELATIONSHIPS = 450


@dataclass(frozen=True)
class GraphDocument:
    id: str
    title: str


@dataclass(frozen=True)
class GraphEntity:
    id: str
    name: str
    type: str
    #: The earliest-ingested readable document that supports it.
    document_id: str


@dataclass(frozen=True)
class GraphRelationship:
    id: str
    source: str
    target: str
    type: str
    quote: str
    document_id: str


@dataclass(frozen=True)
class MemoryGraph:
    #: The sources of the rows below, in the order they were ingested.
    documents: list[GraphDocument]
    entities: list[GraphEntity]
    relationships: list[GraphRelationship]
    #: Everything this caller may read, which is more than the lists when `truncated`.
    total_entities: int
    total_relationships: int
    withheld_entities: int
    withheld_relationships: int
    truncated: bool


def _readable_sources(chunk_ids: set[str], *, workspace_id: str, clearance: int) -> dict[str, dict]:
    """The document behind each chunk, for the chunks this caller may read."""
    if not chunk_ids:
        return {}
    rows = store.read(workspace_id, (
        """
        SELECT c.id, c.ordinal, d.id AS document_id, d.title, d.ingested_at
          FROM chunk c
          JOIN document d ON d.id = c.document_id
         WHERE c.id = ANY(%s) AND c.sensitivity <= %s AND d.sensitivity <= %s
        """,
        ([uuid.UUID(c) for c in chunk_ids], clearance, clearance),
    ))[0].fetchall()
    return {str(r["id"]): r for r in rows}


def _age(source: dict) -> tuple:
    return source["ingested_at"], str(source["document_id"]), source["ordinal"]


@lru_cache(maxsize=1)
def _opened(opener: Callable[..., Driver]) -> Driver:
    # Not the 60 s default, which suits a CLI run: an outage must not hold a worker.
    return opener(wait=2.0)


def shared_driver() -> Driver:
    """One Neo4j driver for the whole process, for reads. Opening one costs more than the queries.

    It holds no tenant state: every query names its workspace. A failure to open is not remembered.
    Do not close it.
    """
    return _opened(store.neo)


def ready_the_graph() -> None:
    """Asks once for what everybody reads. A Neo4j that has just started takes 2.6 s to plan it, 0.06 s after that."""
    read_graph(workspace_id=store.DEFAULT_WORKSPACE_ID, clearance=0)


def read_graph(*, workspace_id: str, clearance: int) -> MemoryGraph:
    """The approved graph, filtered to what `clearance` may read in this workspace.

    Raises `GraphStoreError`, which the API answers as 503, when Neo4j is unavailable.
    """
    ws = require_workspace(workspace_id)
    try:
        found_entities, found_relationships = graph.GraphGateway(shared_driver()).readable_graph(
            graph.GraphContext(workspace_id=ws),
            clearance,
            max_entities=MAX_ENTITIES,
            max_relationships=MAX_RELATIONSHIPS,
        )
    except (DriverError, Neo4jError, OSError) as exc:
        logging.getLogger(__name__).exception("could not read the graph")
        raise graph.GraphStoreError(
            "Institutional memory is not available right now. Try again later."
        ) from exc

    sources = _readable_sources(
        {c for e in found_entities["rows"] for c in e["chunk_ids"]}
        | {r["chunk_id"] for r in found_relationships["rows"]},
        workspace_id=ws,
        clearance=clearance,
    )

    entities = []
    for e in found_entities["rows"]:
        support = [sources[c] for c in e["chunk_ids"] if c in sources]
        if support:
            entities.append((min(support, key=_age), e))
    entities.sort(key=lambda pair: (_age(pair[0]), pair[1]["id"]))

    kept = {e["id"] for _, e in entities}
    relationships = [
        (sources[r["chunk_id"]], r)
        for r in found_relationships["rows"]
        if r["chunk_id"] in sources and r["source"] in kept and r["target"] in kept
    ]
    relationships.sort(key=lambda pair: (_age(pair[0]), pair[1]["source"], pair[1]["type"], pair[1]["target"]))

    dropped_entities = len(found_entities["rows"]) - len(entities)
    dropped_relationships = len(found_relationships["rows"]) - len(relationships)
    total_entities = found_entities["readable"] - dropped_entities
    total_relationships = found_relationships["readable"] - dropped_relationships
    cited = sorted((s for s, _ in entities + relationships), key=_age)

    return MemoryGraph(
        documents=[
            GraphDocument(id=doc_id, title=title)
            for doc_id, title in {str(s["document_id"]): s["title"] for s in cited}.items()
        ],
        entities=[
            GraphEntity(id=e["id"], name=e["name"], type=e["type"], document_id=str(s["document_id"]))
            for s, e in entities
        ],
        relationships=[
            GraphRelationship(
                # Numbered after filtering, so a gap cannot point at a withheld row.
                id=f"r{i}", source=r["source"], target=r["target"], type=r["type"],
                quote=r["quote"], document_id=str(s["document_id"]),
            )
            for i, (s, r) in enumerate(relationships)
        ],
        total_entities=total_entities,
        total_relationships=total_relationships,
        withheld_entities=found_entities["withheld"] + dropped_entities,
        withheld_relationships=found_relationships["withheld"] + dropped_relationships,
        truncated=total_entities > len(entities) or total_relationships > len(relationships),
    )
