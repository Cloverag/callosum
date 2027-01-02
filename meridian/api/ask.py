"""Authenticated Q&A over the frozen retrieval engine.

This route is the HTTP surface for `callosum.retrieve.ask`, used by the assistant
rail: identity from the session, clearance from membership, never from the request.
Graph writes are unchanged — extraction still cannot reach Neo4j from here.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Iterator
from queue import SimpleQueue
from threading import Thread
from typing import Annotated

import httpx
import psycopg
from fastapi import APIRouter, Header, HTTPException, status
from fastapi.responses import StreamingResponse
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, ConfigDict, StringConstraints

from callosum import llm, retrieve, store
from callosum.ingest import locate
from callosum.retrieve import Principal
from meridian.api import errors
from meridian.api.deps import CurrentMember
from meridian.graph import shared_driver

router = APIRouter(prefix="/api", tags=["ask"])

#: Replaces the model's reply when nothing was retrieved: it would have no source at all.
NO_SOURCES_TEXT = "Nothing you can read in this workspace answers that, so there is no answer to give."


#: "[1]", "[2, 14]", "【14†L3】": the ways models write a citation.
_CITED = re.compile(r"[\[【](?:sources?\s*)?\d+[^\[\]【】]*[\]】]", re.IGNORECASE)
_NUMBER = re.compile(r"(?<![\w†-])\d+")
_LINK = re.compile(r"(.+?) —([A-Z_]+)→ (.+?)  \(evidence: ")
_QUOTE = re.compile(r'\(evidence: "(.*)"\)$', re.DOTALL)


def cite_passages(text: str, facts: list[str], passages: list[str]) -> str:
    """Turns the number of a graph fact into that of a passage that holds its quote.

    The engine numbers the passages first and the facts after them (`retrieve._render`), and a
    reader is shown only the passages. A chain of facts ("path: ...") has no quote of its own, so
    it leads to a passage for each link that is listed with one. A fact whose quote is in none of
    the passages keeps its number, which the client leaves out.
    """

    def proofs(fact: str) -> list[int]:
        quote = _QUOTE.search(fact)
        if quote:
            return [i for i, p in enumerate(passages, 1) if locate(quote[1], p)][:1]
        return list(dict.fromkeys(n for link in facts if _QUOTE.search(link) and _in_chain(link, fact) for n in proofs(link)))

    def passage(cited: re.Match[str]) -> str:
        fact = int(cited[0]) - len(passages) - 1
        found = proofs(facts[fact]) if 0 <= fact < len(facts) else []
        return ", ".join(map(str, found)) or cited[0]

    return _CITED.sub(lambda group: _NUMBER.sub(passage, group[0]), text)


def _in_chain(fact: str, chain: str) -> bool:
    """Whether "A —REL→ B  (evidence: ...)" is one of the links of a chain, in which it can stand backwards."""
    link = _LINK.match(fact)
    if not link:
        return False
    a, rel, b = map(re.escape, link.groups())
    return bool(re.search(rf"(?:^path: |[→—] )(?:{a} —{rel}→ {b}|{b} ←{rel}— {a})(?= [—←]|$)", chain))


def _outages() -> tuple[type[Exception], ...]:
    """What a model provider or the graph raises when it is down or answers nonsense.

    A function because `anthropic` is slow to import and only needed once something failed.
    """
    import anthropic

    return (httpx.HTTPError, OSError, RuntimeError, ValueError, DriverError, Neo4jError, anthropic.AnthropicError)


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class AskEvidence(BaseModel):
    #: To open it. Whether this reader may see all of it is asked again there (ADR-020).
    document_id: str | None
    document_title: str
    #: A newer version has replaced this document, so what it says may be out of date.
    replaced: bool
    source: str
    score: float


class AskResponse(BaseModel):
    text: str
    #: No answer was given: nothing was retrieved, or the reply was refused.
    abstained: bool
    #: None when part of the search failed, so nobody counted.
    withheld: int | None
    graph_facts: list[str]
    evidence: list[AskEvidence]
    latency_ms: int


#: Asked for with `Accept`, the answer comes as it is written: one JSON object on each line.
LINES = "application/x-ndjson"
#: Sent first. A browser, a proxy or a virus scanner may keep the first small pieces to itself until it has
#: this much, and the reader would miss every step before the words.
_PADDING = " " * 2048 + "\n"


@router.post("/ask", response_model=AskResponse)
def ask_question(
    req: AskRequest, principal: CurrentMember,
    accept: Annotated[str, Header(include_in_schema=False)] = "",
) -> AskResponse | StreamingResponse:
    """Answer a question for the session principal.

    Evidence *text* is omitted on purpose: titles and the synthesised answer are
    enough for a client, and the leak-sweep must not have to special-case chunk
    bodies that the caller already could not have retrieved as a document.

    With `Accept: application/x-ndjson` the answer comes in lines, each with a `type`: `searching` with the
    names that will be looked up, `reading` once the sources are found, `text` for each piece as it is
    written, then `answer`, which is this same response and replaces the pieces: only it was checked whole.
    Or `error`, with the `status` it would have had.
    """
    if LINES in accept:
        return StreamingResponse(
            _lines(req.question, principal), media_type=LINES,
            # `no-transform`, or the site's proxy compresses it, and keeps it back to do so.
            headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
        )
    return _answer(req.question, principal)


def _lines(question: str, principal: Principal) -> Iterator[str]:
    out: SimpleQueue[dict | None] = SimpleQueue()

    def work() -> None:
        try:
            answer = _answer(question, principal, out.put)
            out.put({"type": "answer", **answer.model_dump()})
        except HTTPException as exc:
            out.put({"type": "error", "status": exc.status_code, **exc.detail})
        except Exception as exc:  # noqa: BLE001 - the status line has gone out, so no handler can answer
            logging.getLogger(__name__).exception("an answer broke off")
            failed = errors.classify(exc)
            out.put({"type": "error", "status": failed.status, "code": failed.code, "detail": failed.detail})
        finally:
            out.put(None)

    # Apart from the reader: one who leaves does not stop it, and the question still reaches the query log.
    Thread(target=work, daemon=True).start()
    yield _PADDING
    while (line := out.get()) is not None:
        yield json.dumps(line, ensure_ascii=False) + "\n"


def _documents_of(evidence: list[retrieve.Evidence], workspace_id: str) -> dict:
    """The document of each passage. The engine gives its title only, and two documents can share one."""
    if not evidence:
        return {}
    try:
        rows, = store.read(workspace_id, ("SELECT id, document_id FROM chunk WHERE id = ANY(%s)", ([e.chunk_id for e in evidence],)))
        return {r["id"]: str(r["document_id"]) for r in rows.fetchall()}
    except psycopg.Error:
        logging.getLogger(__name__).exception("could not look up the sources of an answer")
        return {}  # the answer stands, its sources cannot be opened


def _answer(question: str, principal: Principal, say: Callable[[dict], None] | None = None) -> AskResponse:
    facts: list[str] = []
    passages: list[str] = []

    def planned(plan: retrieve.Plan) -> None:
        # Names on record that this reader may see. Not the search text: that is the model's own wording.
        say({"type": "searching", "names": plan.entities})

    def found(graph_facts: list[str], evidence: list[retrieve.Evidence]) -> None:
        facts.extend(graph_facts)
        passages.extend(e.text for e in evidence)
        say({"type": "reading", "passages": len(passages), "facts": len(facts)})

    def write(piece: str) -> None:
        # With no source at all, what the model says is never shown.
        if facts or passages:
            # The engine passes on whole citations only.
            say({"type": "text", "text": cite_passages(piece, facts, passages)})

    try:
        driver = shared_driver()
        with llm.remembering(f"{principal.workspace_id}:{principal.id}"):
            # No connection of its own: the engine takes one for each read, so none waits on the model.
            answer = retrieve.ask(None, driver, question, principal,
                                  on_plan=say and planned, on_found=say and found, on_text=say and write)
    except _outages() as exc:
        logging.getLogger(__name__).exception("could not answer a question")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "service_unavailable", "detail": "Answers are not available right now. Try again later."},
        ) from exc
    home = _documents_of(answer.evidence, principal.workspace_id)
    sourced = bool(answer.evidence or answer.graph_facts)
    return AskResponse(
        text=cite_passages(answer.text, answer.graph_facts, [e.text for e in answer.evidence]) if sourced else NO_SOURCES_TEXT,
        abstained=not sourced or answer.text == retrieve.ABSTENTION_TEXT,
        withheld=answer.withheld,
        graph_facts=list(answer.graph_facts),
        evidence=[
            AskEvidence(
                document_id=home.get(item.chunk_id),
                document_title=item.document_title,
                replaced=item.replaced,
                source=item.source,
                score=item.score,
            )
            for item in answer.evidence
        ],
        latency_ms=answer.latency_ms,
    )
