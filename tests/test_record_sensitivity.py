"""What was approved from confidential notes stays confidential (P6-A, migration 0034).

The tests above the divider need no database. The rest run deliberately:
``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_record_sensitivity.py``.
"""

from __future__ import annotations

import ast
import importlib
import inspect
import uuid
from datetime import date
from types import SimpleNamespace

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from callosum import identity
from callosum.config import settings
from callosum.retrieve import Principal
from meridian import agenda, board_members, commitments, decisions, meetings, packs, prep, resolutions
from meridian.api import deps, errors

#: Public functions that reach these records without asking who is reading, and why.
NO_READER = {
    "create_decision": "makes a new record",
    "tally": "counts an object the caller already holds",
    "record_delivery_attempt": "no route; P8 dispatch",
}


@pytest.mark.parametrize("name", ["decisions", "commitments", "resolutions", "agenda"])
def test_every_function_asks_who_is_reading_and_every_route_says(name):
    domain = importlib.import_module(f"meridian.{name}")
    asks = set()
    for fn_name, fn in inspect.getmembers(domain, inspect.isfunction):
        if fn.__module__ != domain.__name__ or fn_name.startswith("_") or fn_name in NO_READER:
            continue
        clearance = inspect.signature(fn).parameters.get("clearance")
        assert clearance is not None, f"{name}.{fn_name} would show a restricted record to anyone"
        assert clearance.default in (0, inspect.Parameter.empty), f"{name}.{fn_name} fails open"
        asks.add(fn_name)
    api = importlib.import_module(f"meridian.api.{name}")
    calls = [
        n for n in ast.walk(ast.parse(inspect.getsource(api)))
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        and getattr(n.func.value, "id", "") == "domain" and n.func.attr in asks
    ]
    assert calls
    for call in calls:
        assert "clearance" in {k.arg for k in call.keywords}, f"api/{name}.py:{call.lineno} does not say who is reading"


# --- Against a real Postgres -------------------------------------------------

SECRET = "Halberd"
HIDDEN = 3


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


def _client(ws: str, actor: str, role: str) -> TestClient:
    app = FastAPI()
    for name in ("decisions", "commitments", "resolutions", "agenda", "prep"):
        app.include_router(importlib.import_module(f"meridian.api.{name}").router)
    errors.install_exception_handlers(app)
    who = Principal(id=uuid.UUID(actor), name=role, role=role, clearance=identity.ROLE_TO_CLEARANCE[role], workspace_id=ws)
    for dep in (deps.current_principal, deps.current_voter):
        app.dependency_overrides[dep] = lambda: who
    return TestClient(app)


@pytest.fixture
def b():
    """One open record of every kind from level-3 notes, beside open ones anyone may read."""
    ws, actor = str(uuid.uuid4()), str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"level-{ws[:8]}", ws))
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Raj', 'founder', 4)", (actor,))
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, 'founder', 4, true)",
        (actor, ws),
    )
    top = {"workspace_id": ws, "clearance": 4}
    meeting = meetings.create_meeting("Q4", workspace_id=ws).id
    marcus = board_members.create_member("Marcus Webb", "director", workspace_id=ws, actor_principal_id=actor).id
    priya = board_members.create_member("Priya Nair", "director", workspace_id=ws, actor_principal_id=actor).id
    past = date(2026, 1, 1)

    open_dec = decisions.create_decision(meeting, "Launch in March", workspace_id=ws).id
    decisions.record_stance(open_dec, "Priya Nair", "SUPPORTED", workspace_id=ws)
    decisions.record_stance(open_dec, "Marcus Webb", "OPPOSED", comment=f"{SECRET} runs out of cash", sensitivity=HIDDEN, **top)
    dec = decisions.create_decision(meeting, f"Buy {SECRET}", sensitivity=HIDDEN, workspace_id=ws).id
    plain = commitments.create_commitment(open_dec, "Book the venue", priya, due_date=past, workspace_id=ws).id
    action = commitments.create_commitment(dec, f"Call {SECRET}", marcus, due_date=past, **top).id
    resolution = resolutions.create_resolution(dec, f"{SECRET} resolution", "Resolved.", **top).id
    item = agenda.create_agenda_item(meeting, f"Decision: Buy {SECRET}", description=SECRET, presenter="Marcus", source_decision_id=dec, **top).id
    packs.create_pack(meeting, "Q4 pack", workspace_id=ws)  # an agenda item with no document is named in its review
    yield SimpleNamespace(
        ws=ws, meeting=meeting, marcus=marcus, open_dec=open_dec, dec=dec, plain=plain, action=action,
        resolution=resolution, item=item, top=top,
        low=_client(ws, actor, "advisor"), high=_client(ws, actor, "director"),
    )
    for table in ("audit_event", "board_pack", "agenda_item", "commitment", "resolution_vote", "resolution", "decision_stance",
                  "decision", "board_member", "meeting", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))
    _admin("DELETE FROM principal WHERE id = %s", (actor,))


def _reads(b) -> list[str]:
    m = b.meeting
    return [
        "/api/decisions", f"/api/decisions?meeting_id={m}", f"/api/decisions/{b.open_dec}", f"/api/decisions/{b.dec}",
        "/api/commitments", f"/api/commitments?decision_id={b.dec}", f"/api/commitments/{b.action}",
        f"/api/decisions/{b.dec}/history", f"/api/commitments/{b.action}/history",
        "/api/resolutions", f"/api/resolutions?decision_id={b.dec}", f"/api/resolutions/{b.resolution}",
        f"/api/agenda?meeting_id={m}", f"/api/agenda/{b.item}",
        f"/api/meetings/{m}/readiness", f"/api/meetings/{m}/agenda-suggestions", f"/api/meetings/{m}/pack-review",
    ]


@pytest.mark.integration
def test_no_read_gives_restricted_text_or_ids_to_a_low_reader(b):
    needles = (SECRET, b.dec, b.action, b.resolution)
    for url in _reads(b):
        body = b.low.get(url).text.replace(url, "")
        # A 404 repeats the id the caller sent, which tells them nothing.
        found = [n for n in needles if n in body and n not in url]
        assert found == [], f"{url} gave {found}"
    # The same requests do carry it for someone cleared, or the check above proves nothing.
    assert sum(SECRET in b.high.get(url).text for url in _reads(b)) >= 12


@pytest.mark.integration
def test_what_a_low_reader_is_told_instead(b):
    assert [d["id"] for d in b.low.get("/api/decisions").json()] == [b.open_dec]
    seen = b.low.get(f"/api/decisions/{b.open_dec}").json()
    assert ([s["person_name"] for s in seen["stances"]], seen["withheld_stances"]) == (["Priya Nair"], 1)
    assert b.high.get(f"/api/decisions/{b.open_dec}").json()["withheld_stances"] == 0

    [slot] = b.low.get(f"/api/agenda?meeting_id={b.meeting}").json()
    assert (slot["title"], slot["presenter"], slot["position"], slot["restricted"]) == ("Restricted item", None, 1, True)

    review = b.low.get(f"/api/meetings/{b.meeting}/pack-review").json()
    assert ([c["id"] for c in review["open_commitments"]], review["open_commitments_withheld"]) == ([b.plain], 1)
    assert [i["title"] for i in review["agenda_without_document"]] == ["Restricted item"]


@pytest.mark.integration
def test_a_low_reader_cannot_change_or_build_on_a_restricted_record(b):
    on, to = {"expected_version": 1}, {"new_status": "approved", "expected_version": 1}
    missing = [
        ("PATCH", f"/api/decisions/{b.dec}", on | {"title": "x", "reason": "x"}),
        ("POST", f"/api/decisions/{b.dec}/stance", {"person_name": "Priya Nair", "stance": "SUPPORTED"}),
        ("POST", f"/api/decisions/{b.dec}/transition", to),
        ("POST", f"/api/decisions/{b.dec}/supersede", on | {"new_title": "x"}),
        ("POST", "/api/commitments", {"decision_id": b.dec, "title": "x", "owner_board_member_id": b.marcus}),
        ("PATCH", f"/api/commitments/{b.action}", on | {"title": "x", "reason": "x"}),
        ("POST", f"/api/commitments/{b.action}/updates", on | {"note": "x"}),
        ("POST", "/api/resolutions", {"decision_id": b.dec, "title": "x", "body": "x"}),
        ("PATCH", f"/api/resolutions/{b.resolution}", on | {"title": "x"}),
        ("POST", f"/api/resolutions/{b.resolution}/vote", {"board_member_id": b.marcus, "vote": "for"}),
        ("POST", f"/api/resolutions/{b.resolution}/transition", on | {"new_status": "adopted"}),
        ("POST", f"/api/resolutions/{b.resolution}/supersede", on | {"new_title": "x", "new_body": "x"}),
        ("POST", f"/api/resolutions/{b.resolution}/bridge-commitment", {"owner_board_member_id": b.marcus}),
    ]
    for method, url, body in missing:
        assert b.low.request(method, url, json=body).status_code == 404, f"{method} {url}"

    assert b.low.patch(f"/api/agenda/{b.item}", json=on | {"title": "x"}).status_code == 409
    assert b.low.delete(f"/api/agenda/{b.item}?expected_version=1").status_code == 409
    raised = {"meeting_id": b.meeting, "title": "x", "source_decision_id": b.dec}
    assert b.low.post("/api/agenda", json=raised).status_code == 422
    # Not silently replaced by somebody who cannot see it is there.
    stance = {"person_name": "Marcus Webb", "stance": "SUPPORTED"}
    assert b.low.post(f"/api/decisions/{b.open_dec}/stance", json=stance).status_code == 409


@pytest.mark.integration
def test_what_grows_out_of_a_restricted_decision_is_restricted_too(b):
    assert commitments.get_commitment(b.action, **b.top).sensitivity == HIDDEN
    assert commitments.get_commitment(b.plain, **b.top).sensitivity == 0
    decisions.transition_decision_status(b.dec, "approved", expected_version=1, **b.top)
    new, old = decisions.supersede_decision(b.dec, f"Lease {SECRET}", expected_version=2, **b.top)
    assert (new.sensitivity, old.sensitivity) == (HIDDEN, HIDDEN)
    resolutions.transition_resolution(b.resolution, "adopted", expected_version=1, **b.top)
    bridged = resolutions.bridge_resolution_to_commitment(b.resolution, b.marcus, **b.top)
    assert bridged.sensitivity == HIDDEN


@pytest.mark.integration
def test_readiness_counts_the_whole_board_and_suggestions_do_not(b):
    assert prep.get_meeting_readiness(b.meeting, workspace_id=b.ws)["overdue_commitments_count"] == 2
    sources = {s["source"]["id"] for s in prep.get_agenda_suggestions(b.meeting, workspace_id=b.ws)}
    assert sources == {b.plain, b.open_dec}
