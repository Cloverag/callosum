"""`POST /api/ask` costs a model request, so it is limited per person by default."""

import uuid

import pytest
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from meridian.api import limits
from meridian.api import session as sess
from meridian.api.deps import DEMO_PROVIDER


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    for name in ("MERIDIAN_ASK_LIMIT_PER_MINUTE", "MERIDIAN_RATE_LIMIT_PER_MINUTE", "MERIDIAN_RATE_LIMIT_OFF"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("MERIDIAN_TRUST_PROXY", "true")
    limits.reset()
    yield
    limits.reset()


def _client(session: dict | None = None) -> TestClient:
    async def ok(_request):
        return PlainTextResponse("ok")

    app = Starlette(routes=[Route(p, ok, methods=["POST", "GET"]) for p in ("/api/ask", "/api/meetings")])
    app.add_middleware(limits.RateLimitMiddleware)

    async def with_session(scope, receive, send):
        await app({**scope, "session": session or {}}, receive, send)

    return TestClient(with_session)


def _session(provider: str) -> dict:
    s: dict = {}
    sess.establish(s, principal_id=str(uuid.uuid4()), provider=provider, subject="x")
    return s


def _ask(client: TestClient, times: int, forwarded: str = "203.0.113.7") -> list[int]:
    return [client.post("/api/ask", headers={"x-forwarded-for": forwarded}).status_code for _ in range(times)]


def test_the_eleventh_question_in_a_minute_is_refused_in_the_usual_shape():
    client = _client(_session("https://idp.example"))
    assert _ask(client, 10) == [200] * 10
    refused = client.post("/api/ask")
    assert refused.status_code == 429
    assert refused.json() == {"error": {"code": "rate_limited", "detail": "Too many requests."}}
    assert refused.headers["retry-after"] == "60"


def test_no_other_route_gains_a_default_cap():
    client = _client(_session("https://idp.example"))
    assert {client.post("/api/meetings").status_code for _ in range(60)} == {200}


def test_a_signed_in_person_is_the_same_person_from_any_address():
    client = _client(_session("https://idp.example"))
    codes = [_ask(client, 1, f"198.51.100.{i}")[0] for i in range(11)]
    assert codes == [200] * 10 + [429]


def test_two_signed_in_people_behind_one_address_do_not_share():
    assert _ask(_client(_session("https://idp.example")), 11)[-1] == 429
    assert _ask(_client(_session("https://idp.example")), 1) == [200]


def test_demo_visitors_sharing_one_identity_and_one_proxy_do_not_share():
    client = _client(_session(DEMO_PROVIDER))
    assert _ask(client, 11, "203.0.113.7, 10.0.0.1")[-1] == 429
    assert _ask(client, 1, "203.0.113.8, 10.0.0.1") == [200]


@pytest.mark.parametrize("session", [None, "demo"])
def test_inventing_a_new_visitor_for_every_question_still_runs_out(session):
    client = _client(_session(DEMO_PROVIDER) if session else None)
    # The proxy appends the address it saw, so the last entry stays the same.
    codes = [_ask(client, 1, f"192.0.2.{i}, 198.51.100.9")[0] for i in range(51)]
    assert codes == [200] * 50 + [429]


def test_a_refused_visitor_does_not_spend_the_allowance_of_the_others():
    client = _client(_session(DEMO_PROVIDER))
    _ask(client, 60, "203.0.113.7, 10.0.0.1")
    assert _ask(client, 1, "203.0.113.8, 10.0.0.1") == [200]


@pytest.mark.parametrize("value,allowed", [("2", 2), ("ten", 10), ("", 10)])
def test_the_limit_is_configurable_and_a_typo_keeps_the_default(monkeypatch, value, allowed):
    monkeypatch.setenv("MERIDIAN_ASK_LIMIT_PER_MINUTE", value)
    assert _ask(_client(), allowed + 1) == [200] * allowed + [429]


def test_zero_turns_it_off(monkeypatch):
    monkeypatch.setenv("MERIDIAN_ASK_LIMIT_PER_MINUTE", "0")
    assert set(_ask(_client(), 60)) == {200}
