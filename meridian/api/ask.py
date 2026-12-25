"""Authenticated Q&A over the frozen retrieval engine.

This route is the HTTP surface for `callosum.retrieve.ask`, used by the assistant
rail: identity from the session, clearance from membership, never from the request.
Graph writes are unchanged — extraction still cannot reach Neo4j from here.
"""

from __future__ import annotations

import logging
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, status
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, ConfigDict, StringConstraints

from callosum import retrieve, store
from meridian import documents
from meridian.api.deps import CurrentMember

router = APIRouter(prefix="/api", tags=["ask"])

#: Replaces the model's reply when nothing was retrieved: it would have no source at all.
NO_SOURCES_TEXT = "Nothing you can read in this workspace answers that, so there is no answer to give."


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
    withheld: int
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
            replaced = documents.replaced_chunks(conn, [e.chunk_id for e in answer.evidence])
    except _outages() as exc:
        logging.getLogger(__name__).exception("could not answer a question")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "service_unavailable", "detail": "Answers are not available right now. Try again later."},
        ) from exc
    sourced = bool(answer.evidence or answer.graph_facts)
    return AskResponse(
        text=answer.text if sourced else NO_SOURCES_TEXT,
        abstained=not sourced or answer.text == retrieve.ABSTENTION_TEXT,
        withheld=answer.withheld,
        graph_facts=list(answer.graph_facts),
        evidence=[
            AskEvidence(
                document_title=item.document_title,
                replaced=item.chunk_id in replaced,
                source=item.source,
                score=item.score,
            )
            for item in answer.evidence
        ],
        latency_ms=answer.latency_ms,
    )
