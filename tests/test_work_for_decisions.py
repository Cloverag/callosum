"""A passed decision has work, or a recorded reason why it needs none (P8).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_work_for_decisions.py``.
"""

from __future__ import annotations

from callosum import store
from meridian import commitments, decisions

# `b` is the board this file works on; its teardown is extended below for the new table.
from tests.test_decision_record import _admin, _client, _move, _new, b as board  # noqa: F401  (also skips when ungated)

import pytest

pytestmark = pytest.mark.integration


@pytest.fixture
def b(board):
    yield board
    for table in ("delivery", "decision_no_work", "commitment_update"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (board.ws,))


def _approved(b, title="Reject Pricing Model B", **kw):
    return _move(b, _new(b, title, **kw), "approved")


def _missing(http) -> tuple[list[str], int]:
    got = http.get("/api/decisions/without-work").json()
    return [d["title"] for d in got["items"]], got["withheld"]


def _add(b, d, **kw):
    return commitments.create_commitment(d.id, "Do it", b.sam, workspace_id=b.ws, clearance=4, **kw)


def _cancel(b, c):
    commitments.record_update(c.id, "no", new_status="cancelled", expected_version=c.version, workspace_id=b.ws,
                              clearance=4, actor_principal_id=b.actor)


def test_a_passed_decision_without_work_is_listed_until_it_has_some_or_a_reason(b):
    http = _client(b)
    first, second = _approved(b, "First"), _approved(b, "Second")
    _new(b, "Still open")
    assert _missing(http) == (["First", "Second"], 0)
    assert http.get("/api/decisions/without-work").json()["items"][0]["meeting_title"] == "Q4"

    url = f"/api/decisions/{first.id}"
    assert http.post(f"{url}/no-work", json={"reason": "  "}).status_code == 422
    assert http.post(f"{url}/no-work", json={"reason": "x" * 1001}).status_code == 422
    said = http.post(f"{url}/no-work", json={"reason": " Nothing to do. "})
    assert said.status_code == 201 and (said.json()["reason"], said.json()["said_by"]) == ("Nothing to do.", "Raj")
    assert http.get(f"{url}/record").json()["no_work"] == said.json()
    assert _missing(http) == (["Second"], 0)

    assert http.post(f"{url}/no-work", json={"reason": "again"}).status_code == 409
    assert http.post(f"{url}/no-work/lift").status_code == 204
    assert http.post(f"{url}/no-work/lift").status_code == 404
    assert http.get(f"{url}/record").json()["no_work"] is None and _missing(http) == (["First", "Second"], 0)

    http.post(f"{url}/no-work", json={"reason": "Nothing to do."})
    work = _add(b, first, actor_principal_id=b.actor)  # adding work lifts it
    assert http.get(f"{url}/record").json()["no_work"] is None and _missing(http) == (["Second"], 0)
    assert http.post(f"{url}/no-work", json={"reason": "no"}).status_code == 409
    _cancel(b, work)  # cancelled work is not work
    assert _missing(http) == (["First", "Second"], 0)
    assert http.post(f"{url}/no-work", json={"reason": "Dropped."}).status_code == 201

    with store.pg(b.ws) as conn:
        trail = [r["payload"] for r in conn.execute(
            "SELECT payload FROM audit_event WHERE aggregate_id = %s AND payload ? 'no_work' ORDER BY created_at",
            (first.id,),
        ).fetchall()]
    assert [t["no_work"] for t in trail] == ["said", "lifted", "said", "lifted", "said"]
    assert "Nothing to do" not in str(trail)
    assert second.status == "approved"


def test_only_an_approved_decision_the_reader_may_see_takes_a_reason(b):
    http = _client(b)
    open_one = _new(b)
    assert http.post(f"/api/decisions/{open_one.id}/no-work", json={"reason": "r"}).status_code == 409
    secret = _approved(b, "Halberd", sensitivity=3)
    low = _client(b, 0)
    assert low.post(f"/api/decisions/{secret.id}/no-work", json={"reason": "r"}).status_code == 404
    assert _missing(low) == ([], 1) and "Halberd" not in low.get("/api/decisions/without-work").text
    http.post(f"/api/decisions/{secret.id}/no-work", json={"reason": "r"})
    assert low.post(f"/api/decisions/{secret.id}/no-work/lift").status_code == 404
    assert _missing(low) == ([], 0)


def test_hidden_work_is_never_reported_as_no_work(b):
    d = _approved(b, "Open decision")
    hidden = _add(b, d)
    _admin("UPDATE commitment SET sensitivity = 3 WHERE id = %s", (hidden.id,))
    low, high = _client(b, 0), _client(b)

    assert _missing(low) == _missing(high) == ([], 0)  # neither listed nor counted as withheld
    refused = low.post(f"/api/decisions/{d.id}/no-work", json={"reason": "r"})
    seen = high.post(f"/api/decisions/{d.id}/no-work", json={"reason": "r"})
    assert refused.status_code == 409 and refused.json() == seen.json()  # the same words, whoever asks
    assert hidden.id not in refused.text and "Do it" not in refused.text


def test_hidden_work_lifts_the_reason_too(b):
    d = _approved(b)
    low = _client(b, 0)
    assert low.post(f"/api/decisions/{d.id}/no-work", json={"reason": "r"}).status_code == 201
    c = _add(b, d)
    _admin("UPDATE commitment SET sensitivity = 3 WHERE id = %s", (c.id,))
    assert low.get(f"/api/decisions/{d.id}/record").json()["no_work"] is None and _missing(low) == ([], 0)
