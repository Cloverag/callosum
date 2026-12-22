"""The institutional-memory graph endpoint (P6, #100). Read-only, and it takes no input."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from meridian import graph as domain
from meridian.api.deps import CurrentPrincipal

router = APIRouter(prefix="/api", tags=["graph"])


class _Row(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class GraphDocumentResponse(_Row):
    id: str
    title: str


class GraphEntityResponse(_Row):
    id: str
    name: str
    type: str
    document_id: str


class GraphRelationshipResponse(_Row):
    id: str
    source: str
    target: str
    type: str
    quote: str
    document_id: str


class GraphResponse(_Row):
    documents: list[GraphDocumentResponse]
    entities: list[GraphEntityResponse]
    relationships: list[GraphRelationshipResponse]
    total_entities: int
    total_relationships: int
    #: Counts only, computed on the server (ADR-018).
    withheld_entities: int
    withheld_relationships: int
    truncated: bool


@router.get("/graph", response_model=GraphResponse)
def get_graph(principal: CurrentPrincipal) -> domain.MemoryGraph:
    """The approved graph this caller may read in their active workspace."""
    return domain.read_graph(workspace_id=principal.workspace_id, clearance=principal.clearance)
