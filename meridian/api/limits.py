"""In-process rate limits for public surfaces.

Not a substitute for an edge limiter. One process, one dict, enough to stop a
browser from hammering `POST /auth/demo/select` on the 2-core demo host.

Three things are limited by default: demo sign-in, opening an invitation, and `POST /api/ask`, where every call
costs a model request (`MERIDIAN_ASK_LIMIT_PER_MINUTE`, default 10, `0` turns it off).

Other authenticated domain routes are not limited here by default: the gated suite
issues hundreds of writes from one IP, and a default cap would make CI the
first victim. Set `MERIDIAN_RATE_LIMIT_PER_MINUTE` to apply a process-wide
POST cap in deployment.
"""

from __future__ import annotations

import os
import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from meridian.api import session as sess
from meridian.api.deps import DEMO_PROVIDER

#: Public impersonation is the one unauthenticated write that must not be free.
_DEMO_SELECT = "/auth/demo/select"
_DEMO_PER_MINUTE = 30

#: Opening an invitation needs no session either. Its secret cannot be guessed; this is for the noise.
_INVITATION = "/auth/invitation"
_INVITATION_PER_MINUTE = 30

_ASK = "/api/ask"
_ASK_PER_MINUTE = 10

#: Questions one connecting address may send for all the visitors it speaks for, as a
#: multiple of one visitor's limit. The frontend's proxy speaks for everybody, so this
#: cannot be 1; it is what stops a caller who invents a new visitor for every question.
_ASK_VISITORS_PER_PEER = 5

_hits: dict[str, deque[float]] = defaultdict(deque)

#: Buckets to hold before dropping the idle ones, so many addresses cannot fill memory.
_MAX_BUCKETS = 10_000


def _truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"true", "1", "yes"}


def limiter_disabled() -> bool:
    return _truthy("MERIDIAN_RATE_LIMIT_OFF")


def allow(key: str, *, limit: int, window_s: float, now: float | None = None) -> bool:
    """True when `key` is still inside `limit` events in the trailing window."""
    clock = time.monotonic() if now is None else now
    cutoff = clock - window_s
    if len(_hits) > _MAX_BUCKETS:
        for idle in [k for k, b in _hits.items() if not b or b[-1] <= cutoff]:
            del _hits[idle]
    bucket = _hits[key]
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()
    if len(bucket) >= limit:
        return False
    bucket.append(clock)
    return True


def reset() -> None:
    """Test helper — the buckets are process-global."""
    _hits.clear()


def client_ip(request: Request) -> str:
    """The visitor's address, or the proxy's when no proxy is trusted.

    Behind the demo tunnel every visitor arrives from one address, so one of them could
    use up everybody's allowance. `MERIDIAN_TRUST_PROXY` says the API is reachable only
    through a proxy that sets `X-Forwarded-For`; anywhere else the header is ignored.

    shortcut: a caller who reaches the tunnel directly can invent this header, and so dodge
    the sign-in limit or spend a known address's allowance; use an edge rate limit if that
    matters. `/api/ask` cannot be dodged that way: see `peer_ip`.
    """
    if _truthy("MERIDIAN_TRUST_PROXY"):
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded[:64]
    return request.client.host if request.client else "unknown"


def peer_ip(request: Request) -> str:
    """The address that connected to the trusted proxy, which the caller cannot invent.

    A proxy APPENDS the address it saw to `X-Forwarded-For`, so the last entry is its own
    observation and everything before it is what the caller claimed.
    """
    if _truthy("MERIDIAN_TRUST_PROXY"):
        hops = ",".join(request.headers.getlist("x-forwarded-for")).split(",")
        if hops[-1].strip():
            return hops[-1].strip()[:64]
    return request.client.host if request.client else "unknown"


def _ask_limit() -> int:
    """A typo keeps the default: a misspelt cap must not mean no cap."""
    try:
        return int(os.environ.get("MERIDIAN_ASK_LIMIT_PER_MINUTE", ""))
    except ValueError:
        return _ASK_PER_MINUTE


def _may_ask(request: Request) -> bool:
    limit = _ask_limit()
    if limit <= 0:
        return True
    # The session middleware has already checked the cookie's signature.
    current = sess.read(request.scope.get("session") or {})
    if current is not None and current.provider != DEMO_PROVIDER:
        return allow(f"ask:principal:{current.principal_id}", limit=limit, window_s=60.0)
    # Demo identities are shared by every visitor and free to re-select, so they say nothing
    # about who is asking. The visitor is checked first, so that one who is already over
    # the limit does not also use up the allowance of others behind the same proxy.
    return allow(f"ask:visitor:{client_ip(request)}", limit=limit, window_s=60.0) and allow(
        f"ask:peer:{peer_ip(request)}", limit=limit * _ASK_VISITORS_PER_PEER, window_s=60.0
    )


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        if limiter_disabled() or request.method not in {"POST", "PATCH", "DELETE", "PUT"}:
            return await call_next(request)

        ip = client_ip(request)
        path = request.url.path

        if path == _DEMO_SELECT or path.rstrip("/") == _DEMO_SELECT:
            if not allow(f"demo:{ip}", limit=_DEMO_PER_MINUTE, window_s=60.0):
                return _too_many(request, "demo_select")

        if path.startswith(_INVITATION) and not allow(f"invitation:{ip}", limit=_INVITATION_PER_MINUTE, window_s=60.0):
            return _too_many(request, "invitation")

        if path == _ASK and not _may_ask(request):
            return _too_many(request, "ask")

        raw = os.environ.get("MERIDIAN_RATE_LIMIT_PER_MINUTE", "").strip()
        if raw:
            try:
                cap = int(raw)
            except ValueError:
                cap = 0
            if cap > 0 and not allow(f"post:{ip}", limit=cap, window_s=60.0):
                return _too_many(request, "all_writes")

        return await call_next(request)


def _too_many(request: Request, limit: str) -> JSONResponse:
    # The request never reaches the router, so the log line has no route to name.
    request.state.error = f"rate_limited:{limit}"
    return JSONResponse(
        status_code=429,
        content={"error": {"code": "rate_limited", "detail": "Too many requests."}},
        headers={"Retry-After": "60"},
    )
