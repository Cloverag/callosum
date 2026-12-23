"""One structured log line per request, and the id that ties a failure to it.

The line holds a request id, the method, the ROUTE TEMPLATE, the status and the duration.
It never holds the raw path (ids, and whatever a caller typed into the URL), the query
string, a body, a cookie or a name. A request that matched no route logs `null` rather
than the path it asked for.

Standard library only. This replaces uvicorn's own access line, which prints the raw path
with its query string, including the one-time code on the sign-in callback.
"""

from __future__ import annotations

import json
import logging
import time
import uuid

from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUEST_ID_HEADER = "X-Request-ID"

logger = logging.getLogger("meridian.request")


def configure_logging() -> None:
    logger.setLevel(logging.INFO)
    # uvicorn configures only its own loggers, so without this the line goes nowhere.
    if not logger.hasHandlers():
        logger.addHandler(logging.StreamHandler())
    logging.getLogger("uvicorn.access").disabled = True


class RequestLogMiddleware:
    """Must be the outermost middleware, so that refusals by the others are logged too."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # Always ours: a caller's own id would let them write into the log.
        request_id = uuid.uuid4().hex
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        started = time.perf_counter()
        status: int | None = None

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception as exc:
            state["error"] = type(exc).__name__
            # The server prints the traceback once this is re-raised; the note names the request.
            exc.add_note(f"request_id={request_id}")
            if status is None:
                await JSONResponse(
                    status_code=500,
                    content={
                        "error": {"code": "internal", "detail": "Internal error.", "request_id": request_id}
                    },
                )(scope, receive, send_with_id)
            raise
        finally:
            line = {
                "request_id": request_id,
                "method": scope["method"],
                "route": getattr(scope.get("route"), "path", None),
                "status": status,
                "duration_ms": round((time.perf_counter() - started) * 1000, 1),
            }
            if "error" in state:
                line["error"] = state["error"]
            logger.info(json.dumps(line))
