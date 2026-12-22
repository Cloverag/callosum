"""Neo4j query gateway — the single place that opens Neo4j sessions (P2-RFC-001).

Neo4j has no Row-Level Security, so tenant isolation in the graph lives entirely in the query
text. This module is a **bounded repository**: one method per query shape, no raw-Cypher entry
point. Every method takes a context that carries ``workspace_id`` and injects it as
``$workspace_id``, so tenant scoping cannot be omitted — closing Defect Class **D-001**, the
class of bug that caused F2.

**Scope discipline (P2-RFC-001):** build only what the current migration requires. Today that is
the two operations ``conflicts.py`` needs, the compensating chunk-node delete P4 source
intake needs, and the clearance-filtered read behind ``GET /api/graph``. The frozen, eval-verified query sites in ``store.py`` and ``retrieve.py`` still
open their own (correctly scoped) sessions and are *temporarily* allowlisted by the D-001
ban-test; they migrate here at the next planned retrieval change. Do not add methods for them —
or any speculative helpers — ahead of that.

**Why P4's delete lives here rather than in ``store.py``.** ``store.py`` is one of the five
frozen modules (``CONTRIBUTING.md``), where a change requires a *measured* shortcoming against
the evaluation baseline. ``graph.py`` is not frozen. Routing a new product write through
``store.py`` would convert a product feature into a frozen-core edit and gain nothing for it,
and the D-001 allowlist is a shrink-to-zero list rather than a queue new work may join.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from neo4j import Driver

from callosum.store import DEFAULT_WORKSPACE_ID


class GraphStoreError(Exception):
    """A Neo4j graph-store operation failed.

    Lives here rather than in ``store.py`` because every operation that raises it is a
    gateway operation, and ``store.py`` is frozen.
    """


@dataclass(frozen=True)
class GraphContext:
    """Minimal tenant context for graph access that has no ``Principal`` (e.g. the conflict scan).

    Read paths that already carry a ``Principal`` can pass it directly once those sites migrate;
    for now only the non-frozen conflict scan uses the gateway, and it has no user principal.
    """

    workspace_id: str = DEFAULT_WORKSPACE_ID


class GraphGateway:
    """The one object allowed to open Neo4j sessions. Bounded repository; no raw Cypher."""

    def __init__(self, driver: Driver) -> None:
        self._driver = driver

    def entity_mentions(self, ctx: GraphContext) -> list[dict]:
        """Every entity in the workspace with its earliest source chunk.

        Returns one dict per entity — ``{name, type, chunk_id, ordinal, sensitivity}`` — choosing
        the lowest-ordinal (earliest) mention as the introductory-quote anchor. Scoped to
        ``ctx.workspace_id`` on both the chunk and the entity, so the scan never crosses tenants.
        """
        with self._driver.session() as session:
            result = session.run(
                """
                MATCH (c:Chunk)-[:MENTIONS]->(e:Entity)
                WHERE c.workspace_id = $workspace_id AND e.workspace_id = $workspace_id
                RETURN e.name AS name, e.type AS type,
                       c.id AS chunk_id, c.ordinal AS ordinal, c.sensitivity AS sensitivity
                ORDER BY e.name, c.ordinal ASC
                """,
                workspace_id=ctx.workspace_id,
            )
            seen: dict[tuple, dict] = {}
            for r in result:
                key = (r["name"], r["type"])
                if key not in seen:
                    seen[key] = {
                        "name": r["name"],
                        "type": r["type"],
                        "chunk_id": r["chunk_id"],
                        "ordinal": r["ordinal"],
                        "sensitivity": r["sensitivity"],  # None stays None: _entity_sensitivity fails it closed (#249)
                    }
            return list(seen.values())

    def alias_edge_exists(
        self, ctx: GraphContext, name_a: str, type_a: str, name_b: str, type_b: str
    ) -> bool:
        """True if an ``ALIAS_OF`` edge already exists from a→b within this workspace.

        Entity identity is ``(name, type, workspace_id)``, so the match is tenant-scoped and a
        colliding name in another workspace can never satisfy it.
        """
        with self._driver.session() as session:
            result = session.run(
                """
                MATCH (a:Entity {name: $na, type: $ta, workspace_id: $ws})
                      -[:ALIAS_OF]->
                      (b:Entity {name: $nb, type: $tb, workspace_id: $ws})
                RETURN count(*) AS n
                """,
                na=name_a, ta=type_a, nb=name_b, tb=type_b, ws=ctx.workspace_id,
            )
            rec = result.single()
            return bool(rec and rec["n"] > 0)

    def readable_graph(
        self, ctx: GraphContext, clearance: int, *, max_entities: int, max_relationships: int
    ) -> tuple[dict, dict]:
        """The part of the workspace's graph this clearance may read, and a count of the rest.

        Returns ``(entities, relationships)``. Each is ``{readable, withheld, rows}``: ``rows``
        holds at most the given maximum, and the two counts cover the whole workspace.

        The rule is ``retrieve.graph_search``'s: an edge is readable only if its ``chunk_id``
        resolves to a chunk in this workspace at or below ``clearance``. It also needs a quote
        (``rules.md`` §2). An entity is readable only if a readable chunk mentions it or a
        readable edge touches it. A missing chunk, chunk id, sensitivity or quote compares as
        null in Cypher, which is not true, so each of them withholds.

        Withheld rows leave the store only inside ``count()``. Entity attributes are never
        returned: the node does not record which chunk each came from, so an entity named in
        an open document can carry a role or status written from a restricted one.
        """
        with self._driver.session() as session:
            entities = session.run(
                """
                MATCH (e:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (m:Chunk {workspace_id: $workspace_id})-[:MENTIONS]->(e)
                WHERE m.sensitivity <= $clearance
                WITH e, collect(m.id) AS mentions
                OPTIONAL MATCH (e)-[r]-(:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (src:Chunk {id: r.chunk_id, workspace_id: $workspace_id})
                WHERE src.sensitivity <= $clearance AND r.quote <> ''
                WITH e, mentions, collect(src.id) AS linked
                WITH e.name AS name, e.type AS type, mentions + linked AS chunk_ids,
                     size(linked) AS degree
                ORDER BY degree DESC, name, type
                RETURN count(CASE WHEN size(chunk_ids) > 0 THEN 1 END) AS readable,
                       count(CASE WHEN size(chunk_ids) = 0 THEN 1 END) AS withheld,
                       collect(CASE WHEN size(chunk_ids) > 0
                                    THEN {id: type + ':' + name, name: name, type: type,
                                          chunk_ids: chunk_ids} END)[..$limit] AS rows
                """,
                workspace_id=ctx.workspace_id, clearance=clearance, limit=max_entities,
            ).single().data()
            relationships = session.run(
                """
                MATCH (a:Entity {workspace_id: $workspace_id})
                      -[r]->(b:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (src:Chunk {id: r.chunk_id, workspace_id: $workspace_id})
                WITH a.type + ':' + a.name AS source, type(r) AS relation,
                     b.type + ':' + b.name AS target, r.quote AS quote, src.id AS chunk_id,
                     coalesce(src.sensitivity <= $clearance AND r.quote <> '', false) AS readable
                ORDER BY source, relation, target, chunk_id
                RETURN count(CASE WHEN readable THEN 1 END) AS readable,
                       count(CASE WHEN NOT readable THEN 1 END) AS withheld,
                       collect(CASE WHEN readable AND source IN $ids AND target IN $ids
                                    THEN {source: source, type: relation, target: target,
                                          quote: quote, chunk_id: chunk_id} END)[..$limit] AS rows
                """,
                workspace_id=ctx.workspace_id, clearance=clearance, limit=max_relationships,
                ids=[row["id"] for row in entities["rows"]],
            ).single().data()
        return entities, relationships

    def delete_chunk_nodes(self, ctx: GraphContext, chunk_ids: list[UUID | str]) -> int:
        """Remove bridge ``(:Chunk)`` nodes by id, within this workspace only.

        The compensating half of P4 source intake: the graph is written before Postgres
        commits, so a failed commit has to be able to take the nodes back out.

        **``workspace_id`` is part of the MATCH, not a filter applied afterwards.** A chunk
        id is a UUID and therefore unguessable, but "unguessable" is not an access control —
        and a delete that matched on id alone would let a caller in one tenant remove another
        tenant's node if an id ever leaked or collided. Scoping it here means the query cannot
        be written without the predicate, which is the whole point of the gateway (D-001).

        One ``UNWIND`` rather than a session per id: the previous implementation opened a
        session per chunk, so a 20-chunk document meant 20 round trips on the failure path —
        the path most likely to be running while the database is already unwell.

        Returns the number of nodes actually deleted, which is not always ``len(chunk_ids)``:
        a partial bridge failure leaves fewer nodes than were requested, and the caller may
        want to log the difference.
        """
        if not chunk_ids:
            return 0
        with self._driver.session() as session:
            result = session.run(
                """
                UNWIND $ids AS cid
                MATCH (c:Chunk {id: cid, workspace_id: $workspace_id})
                DETACH DELETE c
                RETURN count(*) AS n
                """,
                ids=[str(c) for c in chunk_ids],
                workspace_id=ctx.workspace_id,
            )
            rec = result.single()
            return int(rec["n"]) if rec else 0
