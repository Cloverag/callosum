"""Why a fact was decided, the rejected list, and bringing one back (P7).

``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_facts_review.py``.
"""

import os
import uuid

import pytest

from tests.test_facts import SECRET, _admin, b  # noqa: F401 - `b` is the fixture

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

pytestmark = pytest.mark.integration


def _row(fact_id: str) -> tuple:
    return _admin(
        "SELECT status, review_reason, reviewed_by, reviewed_at FROM proposed_change WHERE id = %s", (fact_id,))[0]


def test_a_rejection_keeps_its_reason_and_can_be_brought_back(b):  # noqa: F811
    url = f"/api/facts/{b.raj}"
    assert b.exec.post(f"{url}/return").status_code == 409
    assert b.exec.post(f"{url}/reject", json={"reason": "x" * 1001}).status_code == 422
    assert b.exec.post(f"{url}/reject", json={"reason": " Wrong person "}).status_code == 204
    assert b.exec.post(f"/api/facts/{b.rajesh}/reject").status_code == 204
    assert b.founder.post(f"/api/facts/{b.secret}/reject", json={"reason": None}).status_code == 204

    got = b.exec.get("/api/facts/rejected")
    assert SECRET not in got.text
    got = got.json()
    assert (got["total"], got["withheld"]) == (2, 1)
    newest, oldest = got["facts"]
    assert (newest["id"], newest["reason"]) == (b.rajesh, None)
    assert (oldest["id"], oldest["reason"], oldest["decided_by"]) == (b.raj, "Wrong person", "Raj")
    assert oldest["decided_at"] and oldest["source"] == "Raj Malhotra"
    assert b.founder.get("/api/facts/rejected").json()["total"] == 3

    assert b.director.post(f"{url}/return").status_code == 403
    assert b.exec.post(f"/api/facts/{b.secret}/return").status_code == 404
    assert b.exec.post(f"{url}/return").status_code == 204
    assert _row(b.raj) == ("pending", None, None, None)
    assert b.raj in [f["id"] for f in b.exec.get("/api/facts").json()["facts"]]
    assert _admin(
        "SELECT action FROM audit_event WHERE workspace_id = %s AND aggregate_id = %s ORDER BY created_at",
        (b.ws, uuid.UUID(b.raj))) == [("rejected",), ("status_changed",)]


def test_an_approval_keeps_its_reason_and_the_trail_only_its_length(b):  # noqa: F811
    assert b.exec.post(f"/api/facts/{b.raj}/approve", json={"reason": "Seen it"}).status_code == 204
    assert _row(b.raj)[:2] == ("approved", "Seen it")
    assert b.exec.post(f"/api/facts/{b.raj}/return").status_code == 409
    [(payload,)] = _admin(
        "SELECT payload FROM audit_event WHERE workspace_id = %s AND action = 'approved'", (b.ws,))
    assert payload["reason_chars"] == 7 and "Seen it" not in str(payload)
