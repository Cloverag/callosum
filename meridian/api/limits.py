"""In-process rate limits for public surfaces.

Not a substitute for an edge limiter. One process, one dict, enough to stop a
browser from hammering `POST /auth/demo/select` on the 2-core demo host.

Authenticated domain routes are not limited here by default: the gated suite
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

#: Public impersonation is the one unauthenticated write that must not be free.
_DEMO_SELECT = "/auth/demo/select"
_DEMO_PER_MINUTE = 30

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

    shortcut: a caller who reaches the tunnel directly can invent this header and dodge
    the limit, though not use up another visitor's; use an edge rate limit if that matters.
    """
    if _truthy("MERIDIAN_TRUST_PROXY"):
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded[:64]
    return request.client.host if request.client else "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        if limiter_disabled() or request.method not in {"POST", "PATCH", "DELETE", "PUT"}:
            return await call_next(request)

        ip = client_ip(request)
        path = request.url.path

        if path == _DEMO_SELECT or path.rstrip("/") == _DEMO_SELECT:
            if not allow(f"demo:{ip}", limit=_DEMO_PER_MINUTE, window_s=60.0):
                return _too_many()

        raw = os.environ.get("MERIDIAN_RATE_LIMIT_PER_MINUTE", "").strip()
        if raw:
            try:
                cap = int(raw)
            except ValueError:
                cap = 0
            if cap > 0 and not allow(f"post:{ip}", limit=cap, window_s=60.0):
                return _too_many()

        return await call_next(request)


def _too_many() -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={"error": {"code": "rate_limited", "detail": "Too many requests."}},
        headers={"Retry-After": "60"},
    )
