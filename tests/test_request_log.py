"""One log line per request, and nothing in it that a person typed."""

import json
import logging

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from callosum import graph
from meridian.api import errors, limits
from meridian.api.main import app
from meridian.api.observability import RequestLogMiddleware

LINE_KEYS = {"request_id", "method", "route", "status", "duration_ms"}


@pytest.fixture
def lines(caplog):
    caplog.set_level(logging.INFO, logger="meridian.request")
    return lambda: [json.loads(r.getMessage()) for r in caplog.records if r.name == "meridian.request"]


def test_the_line_names_the_route_template_and_never_what_was_typed(lines):
    client = TestClient(app, raise_server_exceptions=False)
    response = client.get(
        "/api/meetings/secret-id?q=secret-query",
        headers={"cookie": "other=secret-cookie", "x-request-id": "secret-forged"},
    )
    (line,) = lines()
    assert set(line) - {"error"} == LINE_KEYS
    assert line["route"] == "/api/meetings/{meeting_id}"
    assert (line["method"], line["status"]) == ("GET", response.status_code)
    assert line["request_id"] == response.headers["x-request-id"]
    assert line["duration_ms"] >= 0
    assert "secret" not in json.dumps(line)


def test_a_question_is_never_logged(lines):
    TestClient(app, raise_server_exceptions=False).post("/api/ask", json={"question": "secret question"})
    (line,) = lines()
    assert line["route"] == "/api/ask"
    assert "secret" not in json.dumps(line)


def test_an_unknown_path_is_logged_without_the_path(lines):
    TestClient(app).get("/secret/path")
    (line,) = lines()
    assert (line["route"], line["status"]) == (None, 404)
    assert "secret" not in json.dumps(line)


def test_a_refusal_by_another_middleware_is_logged_and_carries_an_id(lines, monkeypatch):
    monkeypatch.setenv("MERIDIAN_ASK_LIMIT_PER_MINUTE", "1")
    monkeypatch.delenv("MERIDIAN_RATE_LIMIT_OFF", raising=False)
    limits.reset()
    client = TestClient(app, raise_server_exceptions=False)
    client.post("/api/ask", json={})
    refused = client.post("/api/ask", json={})
    limits.reset()
    assert refused.status_code == 429
    assert refused.headers["x-request-id"] == lines()[-1]["request_id"]
    assert lines()[-1]["error"] == "rate_limited:ask"


def _failing_app() -> FastAPI:
    broken = FastAPI()
    errors.install_exception_handlers(broken)
    broken.add_middleware(RequestLogMiddleware)

    @broken.get("/crash")
    def crash():
        raise RuntimeError("secret detail")

    @broken.get("/outage")
    def outage():
        raise graph.GraphStoreError("graph is down")

    @broken.get("/wrapped")
    def wrapped():
        try:
            raise TimeoutError("secret detail")
        except TimeoutError as exc:
            raise HTTPException(503, detail={"code": "service_unavailable", "detail": "Later."}) from exc

    @broken.get("/refused")
    def refused():
        raise HTTPException(403, detail="No.")

    return broken


@pytest.mark.parametrize(
    "path,status,code,error",
    [
        ("/crash", 500, "internal", "RuntimeError"),
        ("/outage", 503, "service_unavailable", "GraphStoreError"),
        ("/wrapped", 503, "service_unavailable", "TimeoutError"),
    ],
)
def test_a_server_failure_carries_the_id_of_its_log_line(lines, path, status, code, error):
    response = TestClient(_failing_app(), raise_server_exceptions=False).get(path)
    (line,) = lines()
    body = response.json()["error"]
    assert (response.status_code, body["code"]) == (status, code)
    assert body["request_id"] == response.headers["x-request-id"] == line["request_id"]
    assert (line["status"], line["error"]) == (status, error)
    assert "secret" not in response.text + json.dumps(line)


def test_a_crash_still_reaches_the_server_with_the_id_on_its_traceback(lines):
    with pytest.raises(RuntimeError) as crash:
        TestClient(_failing_app()).get("/crash")
    assert crash.value.__notes__ == [f"request_id={lines()[0]['request_id']}"]


def test_a_callers_own_mistake_keeps_the_plain_shape():
    response = TestClient(_failing_app()).get("/refused")
    assert response.json() == {"error": {"code": "forbidden", "detail": "No."}}


def test_uvicorns_line_with_the_raw_path_is_off():
    assert logging.getLogger("uvicorn.access").disabled
