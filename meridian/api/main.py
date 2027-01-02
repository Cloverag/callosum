"""Meridian API entry point.

This file exists to make the architecture boundary real: the product imports the
frozen Callosum engine as a library and serves it over HTTP. Nothing here reaches
into `callosum` internals — it only calls the library's public surface.

Run it (from the repo root, with the venv):
    .venv/bin/uvicorn meridian.api.main:app --reload --port 8000

Then open http://localhost:8000/health  and  http://localhost:8000/health/engine
"""

import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.sessions import SessionMiddleware

# The proof of separation: Meridian depends ON Callosum, as an ordinary import.
import callosum
from callosum import llm, store
from meridian import delivery, documents, notes
from meridian.api import auth, errors
from meridian.api import agenda as agenda_api
from meridian.api import ask as ask_api
from meridian.api import board_members as board_members_api
from meridian.api import commitments as commitments_api
from meridian.api import conflicts as conflicts_api
from meridian.api import demo as demo_api
from meridian.api import decisions as decisions_api
from meridian.api import delivery as delivery_api
from meridian.api import documents as documents_api
from meridian.api import facts as facts_api
from meridian.api import graph as graph_api
from meridian.api import meetings as meetings_api
from meridian.api import minutes as minutes_api
from meridian.api import notes as notes_api
from meridian.api import packs as packs_api
from meridian.api import prep as prep_api
from meridian.api import resolutions as resolutions_api
from meridian.api import workspaces as workspaces_api
from meridian.api.config import api_settings
from meridian.api.limits import RateLimitMiddleware
from meridian.api.observability import RequestLogMiddleware, configure_logging
from meridian.graph import ready_the_graph


def docs_enabled() -> bool:
    """Interactive docs are off on a production host unless explicitly re-opened.

    `/openapi.json` is a map of every write route. A public tunnel should not serve it.
    """
    if os.environ.get("MERIDIAN_EXPOSE_DOCS", "").strip().lower() in {"true", "1", "yes"}:
        return True
    env = (os.environ.get("ENVIRONMENT") or os.environ.get("APP_ENV") or "").strip().lower()
    return env not in {"production", "prod"}


_docs = docs_enabled()


def _resume_extractions() -> None:
    # Notes first: a person is waiting for those.
    for resume in (notes.resume_notes, documents.resume_extractions):
        try:
            resume()
        except Exception:
            logging.getLogger(__name__).exception("could not finish %s", resume.__name__)


def _warm_up() -> None:
    """Does now what the first visitor would wait for. A database that is down is only logged."""
    for ready in (llm.tls, lambda: store.read(store.DEFAULT_WORKSPACE_ID, ("SELECT 1", ())), ready_the_graph):
        try:
            ready()
        except Exception:
            logging.getLogger(__name__).warning("could not get ready ahead of the first request", exc_info=True)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=_warm_up, daemon=True).start()
    # A daemon thread: extraction is slow, and must delay neither startup nor shutdown.
    threading.Thread(target=_resume_extractions, daemon=True).start()
    # Never under pytest: a test sends what it means to send, by calling `delivery` itself.
    if "PYTEST_CURRENT_TEST" not in os.environ:
        delivery.start_worker()
    yield

app = FastAPI(
    title="Meridian API",
    version="0.0.1",
    summary="Board Operating System over the Callosum verified-memory engine.",
    docs_url="/docs" if _docs else None,
    redoc_url="/redoc" if _docs else None,
    openapi_url="/openapi.json" if _docs else None,
    lifespan=lifespan,
)

_settings = api_settings()

# --- CORS Configuration (M-14) ---------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(RateLimitMiddleware)


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    # Swagger UI needs a looser policy; JSON routes do not.
    path = request.url.path
    if path not in {"/docs", "/redoc", "/openapi.json"} and not path.startswith("/docs"):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        )
    return response

# --- Session (ADR-009) -----------------------------------------------------
#
# Installed only when a signing secret is configured. Starting with an unsigned or
# default-signed session would be worse than starting without one: the app would look
# authenticated-capable while handing out cookies anybody could forge.
#
# `httponly=True` is Starlette's default and is not overridden — the session must not
# be readable from JavaScript. `same_site="lax"` is required rather than preferred:
# the OIDC callback is a cross-site GET redirect back from the provider, and `strict`
# would withhold the cookie on exactly that navigation.
if _settings.session_configured():
    app.add_middleware(
        SessionMiddleware,
        secret_key=_settings.session_secret,
        session_cookie=_settings.session_cookie_name,
        max_age=_settings.session_max_age,
        same_site=_settings.session_same_site,
        https_only=_settings.session_https_only,
    )

# --- CSRF (#249 finding 12) ------------------------------------------------
#
# `SameSite=Lax` stops cross-SITE POSTs, but "same site" ignores the port and spans
# sibling subdomains, so a page on another localhost port or subdomain could still
# auto-submit a bodiless form (`/api/conflicts/{id}/approve`, `/auth/logout`) with the
# victim's cookie. A cross-origin page cannot set a custom header without a CORS
# preflight, so requiring one on cookie-carrying writes closes that. Requests with no
# session cookie carry no ambient authority and are left alone.
_UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
CSRF_HEADER = "x-requested-with"


@app.middleware("http")
async def require_csrf_header(request: Request, call_next):
    if (
        request.method in _UNSAFE_METHODS
        and _settings.session_cookie_name in request.cookies
        and not request.headers.get(CSRF_HEADER)
    ):
        return JSONResponse(
            status_code=403,
            content={"error": {"code": "forbidden", "detail": "Missing X-Requested-With header."}},
        )
    return await call_next(request)


# Added last, so it wraps every middleware above and logs what they refuse.
configure_logging()
app.add_middleware(RequestLogMiddleware)


# --- OIDC (ADR-009) --------------------------------------------------------
#
# Registered at startup so a missing issuer is visible immediately, rather than as a
# confusing redirect failure on someone's first login. When it is absent the routes
# still mount and answer 503 — "this server cannot do that yet" — which is a
# deployment state, not a crash.
if _settings.oidc_configured():
    app.state.oauth = auth.build_oauth(_settings)

app.include_router(auth.router)
app.include_router(resolutions_api.router)
app.include_router(board_members_api.router)
app.include_router(agenda_api.router)
app.include_router(meetings_api.router)
app.include_router(packs_api.router)
app.include_router(minutes_api.router)
app.include_router(notes_api.router)
app.include_router(decisions_api.router)
app.include_router(commitments_api.router)
app.include_router(delivery_api.router)
app.include_router(documents_api.router)
app.include_router(conflicts_api.router)
app.include_router(prep_api.router)
app.include_router(workspaces_api.router)
app.include_router(ask_api.router)
app.include_router(graph_api.router)
app.include_router(facts_api.router)
# Mounted unconditionally; the route itself answers 404 unless MERIDIAN_DEMO_SELECTOR
# is explicitly set, so a disabled impersonation endpoint does not announce itself and
# the guard stays testable at request time rather than at import. `include_in_schema`
# is False on the router so OpenAPI does not list the impersonation surface even
# when docs are enabled.
app.include_router(demo_api.router)

# Domain exceptions map to HTTP centrally (P3 §5.3). Registered once here rather than
# caught in each route, so a new endpoint inherits the right statuses — a 409 for a
# stale write, a 404 for a row RLS hid — without restating any of them.
errors.install_exception_handlers(app)


@app.get("/health")
def health() -> dict:
    """Liveness: the Meridian API process is up and serving."""
    return {"status": "ok", "service": "meridian-api", "version": app.version}


@app.get("/health/engine")
def engine_health() -> dict:
    """Confirms Meridian can reach the frozen Callosum engine as a library.

    We only touch the package handle here — no database, no model call — so this
    stays a fast, dependency-free check that the boundary is wired correctly.

    **It does not report where the engine was loaded from.** It used to return
    `callosum.__file__`, an absolute server path, on an unauthenticated endpoint —
    which tells an anonymous caller the deployment layout and the operating user's
    home directory. The version answers the question this check exists for ("is the
    boundary wired, and to what") without the disclosure.
    """
    return {
        "status": "ok",
        "engine": "callosum",
        "engine_version": callosum.__version__,
    }
