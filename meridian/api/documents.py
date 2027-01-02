"""Document API endpoints (Meridian P4).

Exposes HTTP routes for document intake, clearance-gated document listing, single
document retrieval, and extraction quarantine inspection.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from meridian import documents as domain
from meridian import files, paging
from meridian.api.deps import CurrentPrincipal
from meridian.api.later import after

router = APIRouter(prefix="/api/documents", tags=["documents"])


class DocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    doc_type: str
    source_uri: str | None = None
    sensitivity: int
    authored_at: datetime | None = None
    ingested_at: datetime
    #: 1-based position in the supersession chain (`0024_document_version`).
    revision: int = 1
    #: The revision that replaced this one, or null if this is the current revision.
    superseded_by_id: str | None = None
    #: `pending`, `done`, or `failed` when a part could not be read (`/retry` reads it again).
    extraction: str = "done"


class QuarantineResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    document_id: uuid.UUID | None = None
    chunk_id: uuid.UUID | None = None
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


#: Upper bound on one intake's text (#213, #249 finding 9). Every character is embedded
#: and sent through the extractor, so without a cap one request buys unbounded model cost.
#: 1M characters is a few hundred pages; #215 sized it for the 2-core demo host.
MAX_RAW_TEXT_CHARS = 1_000_000


def _not_notes(doc_type: str) -> str:
    if doc_type.strip().lower() == "meeting_notes":
        raise ValueError("Meeting notes are added on the Notes page, with the consent of those present.")
    return doc_type


class IntakeDocumentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(max_length=500)
    doc_type: Annotated[str, Field(max_length=100), AfterValidator(_not_notes)]
    raw_text: str = Field(min_length=1, max_length=MAX_RAW_TEXT_CHARS)
    #: Required, with no default (#143). It used to default to `0` — *public*, the
    #: widest visibility the system has — so a caller who simply omitted the field
    #: published the document to everyone. That is fail-open by default on the one
    #: surface whose purpose is putting confidential material into the system.
    #:
    #: Deriving a default from the caller's clearance would be safer than `0` and is a
    #: reasonable future behaviour, but it is still a guess about a security level.
    #: Automatic classification is its own product decision; until it is taken, intake
    #: requires a deliberate one.
    sensitivity: int
    source_uri: str | None = None


class SupersedeDocumentRequest(IntakeDocumentRequest):
    """The corrected revision's content.

    Identical to intake, because a supersession *is* an intake plus a link — the new
    revision is chunked, embedded, bridged and extracted exactly like any other document.
    Subclassing rather than restating keeps `sensitivity` required with no default, which
    is the decision recorded on the parent (#143); a copied model is a copy that can
    quietly reacquire a default.
    """


class DocumentChainResponse(BaseModel):
    """One document's revision history, as this caller is permitted to see it."""

    #: Readable revisions, oldest first.
    revisions: list[DocumentResponse]
    #: How many revisions in this chain the caller may not see. The whole disclosure —
    #: never a title, an id, or a date (`rules.md` §2, P4's exit criterion).
    withheld: int
    #: The current revision's id, or null when the current revision is withheld.
    #:
    #: Null rather than the newest *readable* revision. That fallback would mark a
    #: superseded document as current, which is worse than saying nothing: the reader
    #: would act on a document the board has already corrected, with no signal.
    current_id: str | None


class LeftOut(QuarantineResponse):
    document_title: str


class LeftOutPage(BaseModel):
    items: list[LeftOut]
    total: int
    next: str | None


class DocumentPage(BaseModel):
    items: list[DocumentResponse]
    total: int
    next: str | None


@router.get("/page", response_model=DocumentPage)
def page_documents(
    principal: CurrentPrincipal,
    limit: Annotated[int, Query(ge=1, le=paging.MOST)] = 50,
    after: str | None = None,
) -> dict:
    """Readable documents page by page, newest first."""
    return domain.page_documents(limit=limit, after=after, workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("", response_model=list[DocumentResponse])
def list_documents(
    principal: CurrentPrincipal, doc_type: str | None = None, published_in_meeting: uuid.UUID | None = None
) -> list[domain.Document]:
    """List documents readable by the authenticated principal in their active workspace."""
    return domain.list_documents(
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        doc_type=doc_type,
        published_in_meeting=published_in_meeting,
    )


@router.get("/quarantine", response_model=list[QuarantineResponse])
def list_quarantine(principal: CurrentPrincipal, document_id: uuid.UUID | None = None) -> list[domain.QuarantineItem]:
    """Quarantined extractions readable by the caller, at their own clearance.

    A quarantine row exposes a quote, a proposed graph fact and a document id, so it is
    a clearance-filtered surface exactly like the document list — not an internal
    diagnostics feed.
    """
    return domain.list_quarantine(
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
        document_id=document_id,
    )


@router.get("/quarantine/page", response_model=LeftOutPage)
def page_quarantine(
    principal: CurrentPrincipal,
    limit: Annotated[int, Query(ge=1, le=paging.MOST)] = 50,
    after: str | None = None,
) -> dict:
    """The same page by page, each with the title of its document."""
    return domain.page_quarantine(limit=limit, after=after, workspace_id=principal.workspace_id, clearance=principal.clearance)


@router.get("/{document_id}", response_model=DocumentResponse)
def get_document(document_id: uuid.UUID, principal: CurrentPrincipal) -> domain.Document:
    """Retrieve a single document by ID, subject to clearance verification."""
    return domain.get_document(
        document_id,
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
    )


class DocumentTextResponse(BaseModel):
    text: str


@router.get("/{document_id}/text", response_model=DocumentTextResponse)
def read_document_text(document_id: uuid.UUID, principal: CurrentPrincipal, response: Response) -> DocumentTextResponse:
    """A document's own words, for a caller cleared for the document and every passage of it (ADR-020)."""
    # No copy may stay in a shared browser after the reader signs out.
    response.headers["Cache-Control"] = "no-store"
    return DocumentTextResponse(
        text=domain.read_text(
            str(document_id), workspace_id=principal.workspace_id, clearance=principal.clearance
        )
    )


class FileTextResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    text: str
    pages_without_text: list[int]
    has_pictures: bool


@router.post("/read-file", response_model=FileTextResponse)
async def read_file(
    kind: Literal["pdf", "docx", "txt", "md", "vtt"], request: Request, _principal: CurrentPrincipal, response: Response
) -> files.ReadFile:
    """The words in a file, for a person to look over before `POST /intake`. Nothing is kept.

    The file is the whole body, not a form field: it is read as it arrives, and stops at the limit.
    """
    response.headers["Cache-Control"] = "no-store"
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > files.MAX_BYTES:
            raise HTTPException(
                status.HTTP_413_CONTENT_TOO_LARGE,
                detail={"code": "file_too_large", "detail": "This file is larger than 10 MB. Split it, or paste its text."},
            )
    return await run_in_threadpool(files.read, bytes(data), kind, max_chars=MAX_RAW_TEXT_CHARS)


@router.post("/intake", status_code=status.HTTP_201_CREATED, response_model=DocumentResponse)
def intake_document(
    req: IntakeDocumentRequest, principal: CurrentPrincipal, background: BackgroundTasks
) -> domain.Document:
    """Intake a source document into tenant memory."""
    return domain.intake_document(
        title=req.title,
        doc_type=req.doc_type,
        raw_text=req.raw_text,
        sensitivity=req.sensitivity,
        # The ceiling is enforced in the domain, so the value here is only ever a
        # request — never a permission. A client that offers the levels a caller may
        # pick is a convenience; the refusal does not depend on it having done so.
        author_clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        author_principal_id=principal.id,
        source_uri=req.source_uri,
        # Extraction runs after the 201 is sent; the document is committed either way.
        schedule=after(background),
    )


@router.get("/{document_id}/versions", response_model=DocumentChainResponse)
def get_version_chain(document_id: uuid.UUID, principal: CurrentPrincipal) -> domain.DocumentChain:
    """Every revision of one document, filtered to what this caller may read.

    404 when the named document is above the caller's clearance — a chain read must not
    be a way around `get_document`'s gate.

    Registered *after* `/{document_id}`, unlike `/quarantine`, which had to come first.
    The extra path segment makes this unambiguous: `/quarantine` could be read as a
    document id, `/{id}/versions` cannot.
    """
    return domain.version_chain(
        str(document_id),
        workspace_id=principal.workspace_id,
        clearance=principal.clearance,
    )


@router.post(
    "/{document_id}/supersede",
    status_code=status.HTTP_201_CREATED,
    response_model=DocumentResponse,
)
def supersede_document(
    document_id: uuid.UUID,
    req: SupersedeDocumentRequest,
    principal: CurrentPrincipal,
    background: BackgroundTasks,
) -> domain.Document:
    """File a corrected revision of an existing document.

    Returns the **new** revision, matching what `POST /intake` returns and what a 201
    means: this is the resource that was created. The predecessor is unchanged apart from
    its forward link, and the caller can re-read it or the chain if they want it.

    There is no `expected_version`. `document` carries no version counter, and that is
    deliberate: a document's mutable state is one nullable pointer, so "already
    superseded" *is* the concurrency conflict and it answers 409 like any other.
    """
    new_document, _old_document = domain.supersede_document(
        str(document_id),
        title=req.title,
        doc_type=req.doc_type,
        raw_text=req.raw_text,
        sensitivity=req.sensitivity,
        # As on intake: the ceiling is enforced in the domain, so this is a request and
        # never a permission. The downgrade floor is enforced there too, against the
        # predecessor's own level rather than anything the client sent.
        author_clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        author_principal_id=principal.id,
        source_uri=req.source_uri,
        schedule=after(background),
    )
    return new_document


@router.post("/{document_id}/retry", status_code=status.HTTP_204_NO_CONTENT)
def retry_extraction(document_id: uuid.UUID, principal: CurrentPrincipal, background: BackgroundTasks) -> None:
    """Read again the parts of a document the model could not read."""
    domain.retry_extraction(
        str(document_id),
        clearance=principal.clearance,
        workspace_id=principal.workspace_id,
        actor_principal_id=str(principal.id),
        schedule=after(background),
    )


class RaiseLevelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sensitivity: int
    reason: str = Field(min_length=1, max_length=1000)


@router.post("/{document_id}/raise-level", response_model=DocumentResponse)
def raise_level(document_id: uuid.UUID, req: RaiseLevelRequest, principal: CurrentPrincipal) -> domain.Document:
    """Close a document to more people. A founder or an admin, with a reason. It is never opened again."""
    return domain.raise_level(
        str(document_id), req.sensitivity, req.reason,
        author_clearance=principal.clearance, workspace_id=principal.workspace_id, actor_principal_id=str(principal.id),
    )


@router.get("/{document_id}/level-history")
def get_level_history(document_id: uuid.UUID, principal: CurrentPrincipal) -> domain.LevelHistory:
    """Who closed it further, when and why, and what was written from it and is open to more people."""
    return domain.level_history(str(document_id), clearance=principal.clearance, workspace_id=principal.workspace_id)
