"""Authenticated Q&A over the frozen retrieval engine.

This route is the HTTP surface for `callosum.retrieve.ask`, used by the assistant
rail: identity from the session, clearance from membership, never from the request.
Graph writes are unchanged — extraction still cannot reach Neo4j from here.
"""

from __future__ import annotations

import logging
import re
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, status
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, ConfigDict, StringConstraints

from callosum import retrieve, store
from callosum.ingest import locate
from meridian.api.deps import CurrentMember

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
        if fact.startswith("path: "):
            return list(dict.fromkeys(n for link in facts if _in_chain(link, fact) for n in proofs(link)))
        quote = _QUOTE.search(fact)
        return [i for i, p in enumerate(passages, 1) if quote and locate(quote[1], p)][:1]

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


@router.post("/ask", response_model=AskResponse)
def ask_question(req: AskRequest, principal: CurrentMember) -> AskResponse:
    """Answer a question for the session principal.

    Evidence *text* is omitted on purpose: titles and the synthesised answer are
    enough for a client, and the leak-sweep must not have to special-case chunk
    bodies that the caller already could not have retrieved as a document.
    """
    try:
        # Not the 60 s default, which suits a CLI run after `docker compose up`: here a
        # graph outage would hold a worker for a minute per question.
        with store.neo(wait=2.0) as driver, store.pg(principal.workspace_id) as conn:
            answer = retrieve.ask(conn, driver, req.question, principal)
    except _outages() as exc:
        logging.getLogger(__name__).exception("could not answer a question")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "service_unavailable", "detail": "Answers are not available right now. Try again later."},
        ) from exc
    sourced = bool(answer.evidence or answer.graph_facts)
    return AskResponse(
        text=cite_passages(answer.text, answer.graph_facts, [e.text for e in answer.evidence]) if sourced else NO_SOURCES_TEXT,
        abstained=not sourced or answer.text == retrieve.ABSTENTION_TEXT,
        withheld=answer.withheld,
        graph_facts=list(answer.graph_facts),
        evidence=[
            AskEvidence(
                document_title=item.document_title,
                replaced=item.replaced,
                source=item.source,
                score=item.score,
            )
            for item in answer.evidence
        ],
        latency_ms=answer.latency_ms,
    )
