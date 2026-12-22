"""Authenticated Q&A over the frozen retrieval engine.

The UI assistant rail still uses a local gold-graph snapshot (issue #100 / P6).
This route is the HTTP surface for `callosum.retrieve.ask`: identity from the
session, clearance from membership, never from the request. Graph writes are
unchanged — extraction still cannot reach Neo4j from here.
"""

from __future__ import annotations

import logging
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, status
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, ConfigDict, StringConstraints

from callosum import retrieve, store
from meridian.api.deps import CurrentPrincipal

router = APIRouter(prefix="/api", tags=["ask"])


def _outages() -> tuple[type[Exception], ...]:
    """What a model provider or the graph raises when it is down or answers nonsense.

    A function because `anthropic` is slow to import and only needed once something failed.
    """
    import anthropic

    return (httpx.HTTPError, RuntimeError, ValueError, DriverError, Neo4jError, anthropic.AnthropicError)


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class AskEvidence(BaseModel):
    document_title: str
    source: str
    score: float


class AskResponse(BaseModel):
    text: str
    withheld: int
    graph_facts: list[str]
    evidence: list[AskEvidence]
    latency_ms: int


@router.post("/ask", response_model=AskResponse)
def ask_question(req: AskRequest, principal: CurrentPrincipal) -> AskResponse:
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
    return AskResponse(
        text=answer.text,
        withheld=answer.withheld,
        graph_facts=list(answer.graph_facts),
        evidence=[
            AskEvidence(
                document_title=item.document_title,
                source=item.source,
                score=item.score,
            )
            for item in answer.evidence
        ],
        latency_ms=answer.latency_ms,
    )
