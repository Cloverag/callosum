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

from concurrent.futures import ThreadPoolExecutor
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
        readable edge touches it. An approved edge goes to every entity of that name, whatever its
        type, so a name shared by several counts only through a mention: an open edge to the one
        would otherwise show that the other exists. Two names that are one thing are counted as one,
        as the page draws them, or two people would read different totals. A missing chunk, chunk id, sensitivity or quote compares as
        null in Cypher, which is not true, so each of them withholds.

        Withheld rows leave the store only inside ``count()``. Entity attributes are never
        returned: the node does not record which chunk each came from, so an entity named in
        an open document can carry a role or status written from a restricted one.
        """
        # The two queries run at once. The edges do not wait for the entities, whose ids they need
        # only when the cap cut some: then they are asked again.
        with ThreadPoolExecutor(max_workers=1) as aside:
            pending = aside.submit(self._readable_edges, ctx, clearance, max_relationships, None)
            entities = self._readable_entities(ctx, clearance, max_entities)
            relationships = pending.result()
        ids = {row["id"] for row in entities["rows"]}
        if entities["readable"] > len(ids):
            relationships = self._readable_edges(ctx, clearance, max_relationships, list(ids))
        else:
            rows = [r for r in relationships["rows"] if r["source"] in ids and r["target"] in ids]
            cut = len(relationships["rows"]) - len(rows)
            relationships |= {"rows": rows, "readable": relationships["readable"] - cut, "withheld": relationships["withheld"] + cut}
        return entities, relationships

    def _readable_entities(self, ctx: GraphContext, clearance: int, limit: int) -> dict:
        # Rows cross as lists, and a chunk id once each: names on every row and repeated ids were
        # over a third of the reply, and the driver unpacks it in Python.
        with self._driver.session() as session:
            found = session.run(
                """
                MATCH (named:Entity {workspace_id: $workspace_id})
                WITH named.name AS name, count(*) AS n
                WITH collect(CASE WHEN n > 1 THEN name END) AS shared
                MATCH (e:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (m:Chunk {workspace_id: $workspace_id})-[:MENTIONS]->(e)
                WHERE m.sensitivity <= $clearance
                WITH shared, e, collect(m.id) AS mentions
                OPTIONAL MATCH (e)-[r]-(:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (src:Chunk {id: r.chunk_id, workspace_id: $workspace_id})
                WHERE src.sensitivity <= $clearance AND r.quote <> ''
                WITH shared, e, mentions, count(src.id) AS degree, collect(DISTINCT src.id) AS linked
                WITH e.name AS name, e.type AS type, degree, EXISTS { (e)-[:ALIAS_OF]->() } AS alias,
                     CASE WHEN size(mentions) > 0 OR NOT e.name IN shared
                          THEN mentions + [c IN linked WHERE NOT c IN mentions] ELSE [] END AS chunk_ids
                ORDER BY degree DESC, name, type
                RETURN count(CASE WHEN size(chunk_ids) > 0 THEN 1 END) AS readable,
                       count(CASE WHEN size(chunk_ids) = 0 AND NOT alias THEN 1 END) AS withheld,
                       collect(CASE WHEN size(chunk_ids) > 0
                                    THEN [type + ':' + name, name, type, chunk_ids] END)[..$limit] AS rows
                """,
                workspace_id=ctx.workspace_id, clearance=clearance, limit=limit,
            ).single().data()
        found["rows"] = [dict(zip(("id", "name", "type", "chunk_ids"), row)) for row in found["rows"]]
        return found

    def _readable_edges(self, ctx: GraphContext, clearance: int, limit: int, ids: list[str] | None) -> dict:
        """`ids` keeps the rows to edges between those entities; None keeps every readable edge."""
        with self._driver.session() as session:
            found = session.run(
                """
                MATCH (a:Entity {workspace_id: $workspace_id})
                      -[r]->(b:Entity {workspace_id: $workspace_id})
                OPTIONAL MATCH (src:Chunk {id: r.chunk_id, workspace_id: $workspace_id})
                WITH a.type + ':' + a.name AS source, type(r) AS relation,
                     b.type + ':' + b.name AS target, r.quote AS quote, src.id AS chunk_id,
                     coalesce(src.sensitivity <= $clearance AND r.quote <> '', false) AS readable
                ORDER BY source, relation, target, chunk_id
                RETURN count(CASE WHEN readable THEN 1 END) AS readable,
                       count(CASE WHEN NOT readable AND relation <> 'ALIAS_OF' THEN 1 END) AS withheld,
                       collect(CASE WHEN readable AND ($ids IS NULL OR source IN $ids AND target IN $ids)
                                    THEN [source, relation, target, quote, chunk_id] END)[..$limit] AS rows
                """,
                workspace_id=ctx.workspace_id, clearance=clearance, limit=limit, ids=ids,
            ).single().data()
        found["rows"] = [dict(zip(("source", "type", "target", "quote", "chunk_id"), row)) for row in found["rows"]]
        return found

    def holds(self, ctx: GraphContext, kind: str, payload: dict) -> bool:
        """True if what this proposal says already stands in the graph, from its own chunk."""
        where = {"workspace_id": ctx.workspace_id, "chunk_id": payload["chunk_id"], "type": payload["type"]}
        with self._driver.session() as session:
            if kind == "add_entity":
                found = session.run(
                    """
                    MATCH (:Chunk {id: $chunk_id, workspace_id: $workspace_id})
                          -[:MENTIONS]->(e:Entity {name: $name, type: $type, workspace_id: $workspace_id})
                    RETURN count(e) AS n
                    """,
                    name=payload["name"], **where,
                )
            else:
                found = session.run(
                    """
                    MATCH (:Entity {name: $source, workspace_id: $workspace_id})
                          -[r {chunk_id: $chunk_id}]->(:Entity {name: $target, workspace_id: $workspace_id})
                    WHERE type(r) = $type
                    RETURN count(r) AS n
                    """,
                    source=payload["source"], target=payload["target"], **where,
                )
            return found.single()["n"] > 0

    def raise_chunk_level(self, ctx: GraphContext, chunk_ids: list[UUID | str], level: int) -> None:
        """Close these passages to everybody below `level`, and with them every fact they prove. Never opens one."""
        with self._driver.session() as session:
            session.run(
                """
                UNWIND $ids AS cid
                MATCH (c:Chunk {id: cid, workspace_id: $workspace_id})
                WHERE c.sensitivity < $level
                SET c.sensitivity = $level
                """,
                ids=[str(c) for c in chunk_ids], workspace_id=ctx.workspace_id, level=level,
            ).consume()

    def move_alias(self, ctx: GraphContext, source: str, target: str, *, from_chunk: str, to_chunk: str, quote: str) -> None:
        """Let an approved "these two are the same" rest on the other of its two passages, the one that is closed now."""
        with self._driver.session() as session:
            session.run(
                """
                MATCH (:Entity {name: $source, workspace_id: $workspace_id})
                      -[r:ALIAS_OF {chunk_id: $from_chunk}]->(:Entity {name: $target, workspace_id: $workspace_id})
                SET r.chunk_id = $to_chunk, r.quote = $quote
                """,
                source=source, target=target, from_chunk=from_chunk, to_chunk=to_chunk, quote=quote,
                workspace_id=ctx.workspace_id,
            ).consume()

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
