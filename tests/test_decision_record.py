"""The decision record (P7): its fields, its evidence, its filters, and the locks the database keeps.

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_decision_record.py``.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum import store
from callosum.config import settings
from callosum.retrieve import Principal
from meridian import board_members, commitments, decisions, meetings, resolutions
from meridian.api import decisions as decisions_api
from meridian.api import deps, errors

pytestmark = pytest.mark.integration

TEXT = "The board met.\nWe reject  Model B because churn doubles.\nThe salary figure is 900."


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


def _document(ws: str, title: str, sensitivity: int, chunk_level: int | None = None) -> str:
    new = str(uuid.uuid4())
    _admin("INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
           " VALUES (%s, %s, %s, 'memo', %s, %s, %s)", (new, ws, title, TEXT, new, sensitivity))
    if chunk_level is not None:
        _admin("INSERT INTO chunk (workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity)"
               " VALUES (%s, %s, 0, %s, 0, %s, %s)", (ws, new, TEXT, len(TEXT), chunk_level))
    return new


@pytest.fixture
def b():
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"record-{ws[:8]}", ws))
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    _admin("INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
           " VALUES (%s, %s, 'founder', 4, true)", (actor, ws))
    meeting = meetings.create_meeting("Q4", workspace_id=ws).id
    sam = board_members.create_member("Sam Roy", "director", workspace_id=ws).id
    yield SimpleNamespace(ws=ws, actor=actor, meeting=meeting, sam=sam)
    for table in ("audit_event", "record_correction", "decision_evidence", "commitment", "resolution", "minutes",
                  "decision_stance", "decision", "chunk", "document", "board_member", "meeting", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))
    _admin("DELETE FROM principal WHERE id = %s", (actor,))


def _client(b, clearance: int = 4) -> TestClient:
    app = FastAPI()
    app.include_router(decisions_api.router)
    errors.install_exception_handlers(app)
    who = Principal(id=uuid.UUID(b.actor), name="Raj", role="founder", clearance=clearance, workspace_id=b.ws)
    app.dependency_overrides[deps.current_principal] = lambda: who
    return TestClient(app)


def _new(b, title="Reject Pricing Model B", **kw):
    return decisions.create_decision(b.meeting, title, workspace_id=b.ws, **kw)


def _move(b, d, status, **kw):
    return decisions.transition_decision_status(
        d.id, status, expected_version=d.version, workspace_id=b.ws, clearance=4, actor_principal_id=b.actor, **kw
    )


def test_the_fields_are_recorded_corrected_and_settled(b):
    http = _client(b)
    made = http.post("/api/decisions", json={
        "meeting_id": b.meeting, "title": "Hire", "topic": " Team ", "requested_approval": "Approve one hire",
        "owner_board_member_id": b.sam, "effective_date": "2027-02-01",
    }).json()
    assert (made["topic"], made["owner_name"], made["effective_date"], made["settled_at"], made["settled_by"]) == (
        "Team", "Sam Roy", "2027-02-01", None, None)
    url = f"/api/decisions/{made['id']}"

    patched = http.patch(url, json={"expected_version": 1, "reason": "wrong", "topic": None,
                                    "owner_board_member_id": None}).json()
    assert (patched["topic"], patched["owner_name"], patched["requested_approval"]) == (None, None, "Approve one hire")
    (correction,) = http.get(f"{url}/history").json()["corrections"]
    assert correction["changes"] == {"topic": {"from": "Team", "to": None},
                                     "owner_board_member_id": {"from": b.sam, "to": None}}

    step = {"new_status": "rejected", "expected_version": 2, "effective_date": "2027-03-01"}
    assert http.post(f"{url}/transition", json=step).status_code == 422
    done = http.post(f"{url}/transition", json=step | {"new_status": "approved"}).json()
    assert (done["effective_date"], done["settled_by"]) == ("2027-03-01", "Raj") and done["settled_at"]


def test_an_owner_must_be_an_active_member_of_this_board_but_may_stay_after_leaving(b):
    http = _client(b)
    body = {"meeting_id": b.meeting, "title": "x", "owner_board_member_id": str(uuid.uuid4())}
    assert http.post("/api/decisions", json=body).status_code == 422
    d = _new(b, owner_board_member_id=b.sam)
    _admin("UPDATE board_member SET active = false WHERE id = %s", (b.sam,))
    assert http.post("/api/decisions", json=body | {"owner_board_member_id": b.sam}).status_code == 422
    kept = decisions.update_decision(d.id, expected_version=1, reason="r", title="y", owner_board_member_id=b.sam,
                                     workspace_id=b.ws)
    assert kept.owner_name == "Sam Roy"


@pytest.mark.parametrize("outcome", ["rejected", "withdrawn"])
@pytest.mark.parametrize("first", ["approved", "deferred"])
def test_a_refused_replacement_frees_what_it_would_have_replaced(b, first, outcome):
    old = _move(b, _new(b), first)
    new, old = decisions.supersede_decision(old.id, "Again", expected_version=old.version, topic="Price",
                                            owner_board_member_id=b.sam, workspace_id=b.ws)
    assert (new.topic, new.owner_name, old.superseded_by_id) == ("Price", "Sam Roy", new.id)
    assert _move(b, new, outcome).status == outcome
    if outcome == "withdrawn":
        with pytest.raises(commitments.CommitmentLockedError):
            commitments.create_commitment(new.id, "Work", b.sam, workspace_id=b.ws)
        with pytest.raises(resolutions.ResolutionLockedError):
            resolutions.create_resolution(new.id, "R", "text", workspace_id=b.ws)
    freed = decisions.get_decision(old.id, workspace_id=b.ws)
    assert (freed.superseded_by_id, freed.status) == (None, first)


def _again(b, d, title):
    now = decisions.get_decision(d.id, workspace_id=b.ws)
    return decisions.supersede_decision(d.id, title, expected_version=now.version, workspace_id=b.ws)[0]


def _stand(b, *ds):
    now = [decisions.get_decision(d.id, workspace_id=b.ws) for d in ds]
    return [(d.status, d.superseded_by_id) for d in now]


def test_a_replacement_that_was_put_off_still_replaces_when_it_is_taken_up_and_passed(b):
    """Otherwise two decisions that contradict each other are both in force."""
    old = _move(b, _new(b), "approved")
    off = _move(b, _again(b, old, "New price"), "deferred")
    assert _stand(b, old, off) == [("approved", off.id), ("deferred", None)]
    refused = _move(b, _again(b, off, "New price, again"), "rejected")
    assert _stand(b, old, off, refused) == [("approved", off.id), ("deferred", None), ("rejected", None)]
    last = _again(b, off, "New price, at last")
    assert _stand(b, old, off) == [("approved", last.id), ("deferred", last.id)]
    _move(b, last, "approved")
    assert _stand(b, old, off) == [("superseded", last.id), ("deferred", last.id)]


def test_a_decision_in_force_can_get_another_replacement_while_the_first_is_put_off(b):
    old = _move(b, _new(b), "approved")
    off = _move(b, _again(b, old, "Later"), "deferred")
    other = _again(b, old, "Now")
    with pytest.raises(decisions.DecisionLockedError):
        _again(b, old, "A third")
    _move(b, other, "approved")
    assert _stand(b, old, off) == [("superseded", other.id), ("deferred", other.id)]
    with pytest.raises(decisions.DecisionLockedError):
        _again(b, off, "Later, after all")  # or it would be in force beside the other


def test_withdrawn_is_only_from_proposed_and_is_final(b):
    gone = _move(b, _new(b), "withdrawn")
    with pytest.raises(decisions.DecisionLockedError):
        _move(b, gone, "approved")
    with pytest.raises(decisions.DecisionLockedError):
        _move(b, _move(b, _new(b), "approved"), "withdrawn")


def test_search_filters_topics_and_the_order_of_meeting_days(b):
    later = meetings.create_meeting("Later", workspace_id=b.ws).id
    _admin("UPDATE meeting SET scheduled_start = now() + interval '30 days' WHERE id = %s", (later,))
    model = decisions.create_decision(later, "Reject Pricing Model B", topic="Pricing", workspace_id=b.ws)
    hire = _new(b, "Hire 100% remote", owner_board_member_id=b.sam, rationale="cheaper offices")
    done = _move(b, _new(b, "Open an office", topic="Places"), "approved")
    _new(b, "Secret plan", topic="Hidden", sensitivity=3)

    def page(**kw):
        got = decisions.page_decisions(limit=50, workspace_id=b.ws, **kw)
        return [d.id for d in got["items"]], got["total"], got["counts"]

    assert page()[0] == [model.id, hire.id, done.id]  # open first, then by the day the board met
    assert page(q="why did we reject pricing model B")[0] == [model.id]
    assert page(q="offices")[0] == [hire.id, done.id]  # full text, over rationale and title
    assert page(q="0% rem")[0] == [hire.id] and page(q="%")[0] == [hire.id] and page(q="_")[0] == []
    assert page(q="ric")[0] == [model.id]  # inside a topic or title
    assert page(topic="Pricing")[0] == [model.id] and page(owner_board_member_id=b.sam)[0] == [hire.id]
    assert page(meeting_id=b.meeting, statuses=["approved"]) == ([done.id], 1, {"proposed": 1, "approved": 1})
    first = decisions.page_decisions(limit=1, workspace_id=b.ws)
    second = decisions.page_decisions(limit=1, after=first["next"], workspace_id=b.ws)
    assert [d.id for d in first["items"] + second["items"]] == [model.id, hire.id]
    assert _client(b, 0).get("/api/decisions/topics").json() == ["Places", "Pricing"]
    assert _client(b).get("/api/decisions/topics").json() == ["Hidden", "Places", "Pricing"]
    assert _client(b).get("/api/decisions/page", params={"q": "ric", "owner": b.sam}).json()["total"] == 0


def test_evidence_is_the_documents_own_words_and_only_for_whoever_may_read_all_of_it(b):
    d = _move(b, _new(b), "approved")  # evidence may be added in any status
    url = f"/api/decisions/{d.id}/evidence"
    doc, secret = _document(b.ws, "Memo", 1, chunk_level=1), _document(b.ws, "Pay review", 0, chunk_level=3)
    high, low = _client(b), _client(b, 2)

    assert high.post(url, json={"document_id": doc, "quote": "churn halves"}).status_code == 422
    body = {"document_id": secret, "quote": "reject Model B because"}
    assert low.post(url, json=body).status_code == 404  # one passage above them refuses all of it
    made = high.post(url, json=body)
    assert made.status_code == 201 and made.json()["quote"] == "reject  Model B because"
    assert (made.json()["added_by"], made.json()["document_title"]) == ("Raj", "Pay review")
    assert high.post(url, json=body).status_code == 409

    record = f"/api/decisions/{d.id}/record"
    assert [e["id"] for e in high.get(record).json()["evidence"]] == [made.json()["id"]]
    hidden = low.get(record)
    assert (hidden.json()["evidence"], hidden.json()["evidence_withheld"]) == ([], 1)
    for word in ("Pay review", "Model B because", secret, made.json()["id"]):
        assert word not in hidden.text

    remove = f"{url}/{made.json()['id']}/remove"
    assert low.post(remove).status_code == 404
    assert high.post(remove).status_code == 204 and high.post(remove).status_code == 404
    assert high.get(record).json()["evidence"] == [] and low.get(record).json()["evidence_withheld"] == 0
    assert high.post(url, json=body).status_code == 201  # a removed quote may be added again

    # A decision above the reader takes none from them, nor gives one up, though they may read the document.
    body["document_id"] = doc
    kept = low.post(url, json=body)
    assert kept.status_code == 201
    _admin("UPDATE decision SET sensitivity = 3 WHERE id = %s", (d.id,))
    assert low.post(f"{url}/{kept.json()['id']}/remove").status_code == 404
    assert low.post(url, json=body | {"quote": "Model B"}).status_code == 404
    assert high.post(url, json=body | {"quote": "Model B"}).status_code == 201
    with store.pg(b.ws) as conn:
        assert conn.execute("SELECT count(*) AS n FROM decision_evidence").fetchone()["n"] == 4  # the removed row stays


def test_the_record_shows_what_came_of_it_and_counts_what_it_may_not(b):
    old = _move(b, _new(b, "Old"), "approved")
    new, old = decisions.supersede_decision(old.id, "New", expected_version=old.version, workspace_id=b.ws)
    resolutions.create_resolution(old.id, "Resolved", "text", workspace_id=b.ws)
    commitments.create_commitment(old.id, "Open work", b.sam, workspace_id=b.ws)
    secret = commitments.create_commitment(old.id, "Halberd", b.sam, workspace_id=b.ws).id
    _admin("UPDATE commitment SET sensitivity = 3 WHERE id = %s", (secret,))

    full = _client(b).get(f"/api/decisions/{old.id}/record").json()
    assert (full["meeting_title"], full["replaced_by"]["title"], full["replaced_by_withheld"]) == ("Q4", "New", False)
    assert [r["title"] for r in full["resolutions"]] == ["Resolved"]
    assert {c["title"]: c["owner_name"] for c in full["commitments"]} == {"Open work": "Sam Roy", "Halberd": "Sam Roy"}
    assert full["commitments_withheld"] == 0
    assert [r["id"] for r in _client(b).get(f"/api/decisions/{new.id}/record").json()["replaces"]] == [old.id]

    _admin("UPDATE decision SET sensitivity = 3 WHERE id = %s", (new.id,))
    less = _client(b, 0).get(f"/api/decisions/{old.id}/record")
    assert (less.json()["replaced_by"], less.json()["replaced_by_withheld"]) == (None, True)
    assert [c["title"] for c in less.json()["commitments"]] == ["Open work"] and less.json()["commitments_withheld"] == 1
    assert "Halberd" not in less.text and secret not in less.text
    assert _client(b, 0).get(f"/api/decisions/{new.id}/record").status_code == 404


def test_the_app_can_delete_from_three_tables_and_no_other():
    with psycopg.connect(settings().postgres_dsn) as conn:
        may = conn.execute("SELECT array_agg(table_name::text ORDER BY table_name) FROM information_schema.table_privileges"
                           " WHERE grantee = 'callosum_app' AND privilege_type = 'DELETE'").fetchone()[0]
    assert may == ["agenda_item", "board_pack_item", "meeting_document"]


def test_the_database_itself_keeps_a_settled_decision_and_final_minutes(b):
    d, other = _new(b), _new(b, "Still open")
    decisions.record_stance(d.id, "Sam Roy", "SUPPORTED", workspace_id=b.ws)
    d = _move(b, d, "approved")
    minutes = str(uuid.uuid4())
    _admin("INSERT INTO minutes (id, workspace_id, meeting_id, body, status, finalised_at)"
           " VALUES (%s, %s, %s, 'Said', 'final', now())", (minutes, b.ws, b.meeting))

    for sql, key in (
        ("UPDATE decision SET title = 'x' WHERE id = %s", d.id),
        ("UPDATE decision SET status = 'proposed' WHERE id = %s", d.id),
        ("UPDATE decision SET settled_by = NULL WHERE id = %s", d.id),
        ("UPDATE decision_stance SET stance = 'OPPOSED' WHERE decision_id = %s", d.id),
        ("INSERT INTO decision_stance (decision_id, person_name, stance, workspace_id)"
         " SELECT id, 'Pat', 'OPPOSED', workspace_id FROM decision WHERE id = %s", d.id),
        (f"UPDATE decision_stance SET decision_id = '{other.id}' WHERE decision_id = %s", d.id),
        ("UPDATE decision SET id = uuid_generate_v4() WHERE id = %s", d.id),
        ("UPDATE minutes SET body = 'x' WHERE id = %s", minutes),
        ("UPDATE minutes SET id = uuid_generate_v4() WHERE id = %s", minutes),
        ("DELETE FROM meeting WHERE id = %s", b.meeting),  # would take all of it along
        ("DELETE FROM decision_stance WHERE decision_id = %s", d.id),
        ("DELETE FROM decision WHERE id = %s", d.id),
        ("DELETE FROM minutes WHERE id = %s", minutes),
        ("DELETE FROM decision_evidence WHERE decision_id = %s", d.id),
    ):
        with pytest.raises((psycopg.errors.RestrictViolation, psycopg.errors.InsufficientPrivilege)):
            with store.pg(b.ws) as conn:
                conn.execute(sql, (key,))
