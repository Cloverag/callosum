"""The pack review (P5-C): stale material, missing material, open commitments.

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.

Definitions are the ones proposed and reviewed on #226. The review is a completeness
claim ("can I proceed with this pre-read?"), so under ADR-018 it COUNTS what a caller
may not read and never names it. Withholding tests therefore assert against the raw
response body, as `test_meeting_material.py` does: a hidden title reaching any key is
the failure, not just one reaching the list under test.

Harness mirrors `tests/test_meeting_material.py`.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from datetime import date, timedelta

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.middleware.sessions import SessionMiddleware

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

from callosum import identity, llm
from callosum.config import settings
from meridian import board_members, commitments, decisions
from meridian.api import agenda as agenda_api
from meridian.api import auth, errors
from meridian.api import documents as documents_api
from meridian.api import meetings as meetings_api
from meridian.api import packs as packs_api
from meridian.api import prep as prep_api

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("any_role_may_write")]

ISSUER = "https://keycloak.example/realms/meridian"
INVESTOR = 1
CONFIDENTIAL = 3


# --- Harness -----------------------------------------------------------------


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)
        conn.commit()


def _audit_count(ws: str) -> int:
    with psycopg.connect(settings().postgres_dsn) as conn:
        return conn.execute("SELECT count(*) FROM audit_event WHERE workspace_id = %s", (ws,)).fetchone()[0]


class _StubClient:
    def __init__(self, claims):
        self._claims = claims

    async def authorize_access_token(self, request):
        return {"userinfo": self._claims}


@pytest.fixture(autouse=True)
def mock_llm_embed(monkeypatch):
    def _deterministic_embed(texts: list[str], input_type: str = "document") -> list[list[float]]:
        vectors = []
        for t in texts:
            seed = int(hashlib.md5(t.encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF
            vectors.append([0.001 * ((i + int(seed * 100)) % 10 + 1) for i in range(1024)])
        return vectors

    monkeypatch.setattr(llm, "embed", _deterministic_embed)


@pytest.fixture(autouse=True)
def stub_extraction(monkeypatch):
    from callosum import extract

    monkeypatch.setattr(
        extract, "extract",
        lambda chunk_text: extract.VerifiedExtraction(entities=[], relationships=[], spans={}, failures=[]),
    )


@pytest.fixture
def restore_client():
    original = auth._client
    yield
    auth._client = original


def _app(subject: str) -> FastAPI:
    application = FastAPI()
    application.add_middleware(SessionMiddleware, secret_key="test-secret-not-for-use")
    for module in (auth, documents_api, meetings_api, packs_api, agenda_api, prep_api):
        application.include_router(module.router)
    errors.install_exception_handlers(application)
    auth._client = lambda request: _StubClient({"sub": subject, "iss": ISSUER})  # type: ignore[assignment]
    return application


def _workspace(label: str) -> str:
    ws = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"{label}-{ws[:6]}", ws))
    return ws


def _person(ws: str, role: str) -> tuple[TestClient, str]:
    """A signed-in member of `ws`. Clearance derives from `role` (#166)."""
    subject = f"sub-{uuid.uuid4()}"
    pid = str(uuid.uuid4())
    clearance = identity.ROLE_TO_CLEARANCE[role]
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, %s, %s)", (pid, f"User {pid[:6]}", role, clearance))
    _admin("INSERT INTO principal_identity (principal_id, provider, subject) VALUES (%s, %s, %s)", (pid, ISSUER, subject))
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, %s, %s, true)",
        (pid, ws, role, clearance),
    )
    client = TestClient(_app(subject), follow_redirects=False)
    assert client.get("/auth/callback").status_code == 303
    assert client.post("/auth/workspace", json={"workspace_id": ws}).status_code == 200
    return client, pid


def _cleanup(principal_ids: list[str], ws: str) -> None:
    for table in (
        "audit_event", "commitment_update", "commitment", "decision", "board_member",
        "board_pack_item", "board_pack", "agenda_item", "meeting_document", "meeting",
        "extraction_failure", "proposed_change", "chunk",
    ):
        _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    # Break the revision chain first, or the self-FK refuses the delete.
    _admin("UPDATE document SET superseded_by_id = NULL WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM document WHERE workspace_id = %s", (ws,))
    _admin("DELETE FROM membership WHERE workspace_id = %s", (ws,))
    for pid in principal_ids:
        _admin("DELETE FROM principal WHERE id = %s", (pid,))
    _admin("DELETE FROM workspace WHERE id = %s", (ws,))


def _ok(res, code: int = 201) -> dict:
    assert res.status_code == code, res.text
    return res.json()


def _intake(client: TestClient, title: str, sensitivity: int) -> dict:
    body = {"title": title, "doc_type": "memo", "raw_text": f"{title} body text", "sensitivity": sensitivity}
    return _ok(client.post("/api/documents/intake", json=body))


def _supersede(client: TestClient, doc_id: str, title: str, sensitivity: int) -> dict:
    body = {"title": title, "doc_type": "memo", "raw_text": f"{title} revised text", "sensitivity": sensitivity}
    return _ok(client.post(f"/api/documents/{doc_id}/supersede", json=body))


def _assign(client: TestClient, meeting_id: str, doc_id: str) -> None:
    _ok(client.post(f"/api/meetings/{meeting_id}/material", json={"document_id": doc_id}))


def _agenda(client: TestClient, meeting_id: str, title: str) -> dict:
    return _ok(client.post("/api/agenda", json={"meeting_id": meeting_id, "title": title}))


def _add(client: TestClient, pack_id: str, doc_id: str, agenda_item_id: str | None = None) -> dict:
    body = {"document_id": doc_id}
    if agenda_item_id:
        body["agenda_item_id"] = agenda_item_id
    return _ok(client.post(f"/api/packs/{pack_id}/items", json=body))


def _review(client: TestClient, meeting_id: str):
    return client.get(f"/api/meetings/{meeting_id}/pack-review")


@pytest.fixture
def board(restore_client):
    """A director (clearance 3) and an investor (clearance 1) in one workspace, with a
    meeting and a draft pack. Yields (director, investor, ws, meeting_id, pack_id)."""
    ws = _workspace("review")
    director, d_pid = _person(ws, "director")
    investor, i_pid = _person(ws, "investor")
    try:
        meeting_id = _ok(director.post("/api/meetings", json={"title": "Q4 Board"}))["id"]
        pack_id = _ok(director.post("/api/packs", json={"meeting_id": meeting_id, "title": "Q4 pack"}))["id"]
        yield director, investor, ws, meeting_id, pack_id
    finally:
        _cleanup([d_pid, i_pid], ws)


# --- No pack -----------------------------------------------------------------


def test_no_pack_yet_reports_nothing_about_a_pack(restore_client):
    ws = _workspace("nopack")
    client, pid = _person(ws, "director")
    try:
        meeting_id = _ok(client.post("/api/meetings", json={"title": "Empty"}))["id"]
        _assign(client, meeting_id, _intake(client, "Assigned memo", INVESTOR)["id"])
        _agenda(client, meeting_id, "Strategy")

        body = _ok(_review(client, meeting_id), 200)
        assert body["pack_id"] is None and body["pack_version_no"] is None
        assert body["stale"] == [] and body["stale_withheld"] == 0
        assert body["assigned_not_in_pack"] == [] and body["assigned_withheld"] == 0
        assert body["agenda_without_document"] == []
    finally:
        _cleanup([pid], ws)


def test_an_unknown_meeting_is_404(board):
    director, *_ = board
    assert _review(director, str(uuid.uuid4())).status_code == 404


# --- 1. Stale material -------------------------------------------------------


def test_an_item_with_a_readable_successor_is_stale(board):
    director, investor, _, meeting_id, pack_id = board
    old = _intake(director, "Plan v1", INVESTOR)
    _add(director, pack_id, old["id"])
    new = _supersede(director, old["id"], "Plan v2", INVESTOR)

    for reader in (director, investor):
        body = _ok(_review(reader, meeting_id), 200)
        assert [s["document_id"] for s in body["stale"]] == [old["id"]]
        assert body["stale"][0]["successor_id"] == new["id"]
        assert body["stale"][0]["successor_title"] == "Plan v2"
        assert body["stale_withheld"] == 0


def test_a_current_item_is_not_stale(board):
    director, _, _, meeting_id, pack_id = board
    _add(director, pack_id, _intake(director, "Current deck", INVESTOR)["id"])
    body = _ok(_review(director, meeting_id), 200)
    assert body["stale"] == [] and body["stale_withheld"] == 0


def test_a_hidden_successor_is_counted_never_named(board):
    director, investor, _, meeting_id, pack_id = board
    old = _intake(director, "Comp memo v1", INVESTOR)
    _add(director, pack_id, old["id"])
    hidden = _supersede(director, old["id"], "HIDDEN_SUCCESSOR_TITLE", CONFIDENTIAL)

    # The director can read the successor: listed, not counted.
    body = _ok(_review(director, meeting_id), 200)
    assert [s["successor_id"] for s in body["stale"]] == [hidden["id"]]
    assert body["stale_withheld"] == 0

    # The investor cannot: counted, and nothing about it on the wire.
    res = _review(investor, meeting_id)
    body = _ok(res, 200)
    assert body["stale"] == []
    assert body["stale_withheld"] == 1
    assert "HIDDEN_SUCCESSOR_TITLE" not in res.text
    assert hidden["id"] not in res.text


# --- 2a. Assigned but not in the pack ----------------------------------------


def test_assigned_material_missing_from_the_pack_is_listed_and_all_hidden_is_counted(board):
    director, investor, _, meeting_id, pack_id = board
    in_pack = _intake(director, "In the pack", INVESTOR)
    missing = _intake(director, "Forgotten forecast", INVESTOR)
    secret = _intake(director, "SECRET_ASSIGNED_TITLE", CONFIDENTIAL)
    secret_in_pack = _intake(director, "SECRET_PACKED_TITLE", CONFIDENTIAL)
    for d in (in_pack, missing, secret, secret_in_pack):
        _assign(director, meeting_id, d["id"])
    _add(director, pack_id, in_pack["id"])
    _add(director, pack_id, secret_in_pack["id"])

    body = _ok(_review(director, meeting_id), 200)
    assert [m["document_id"] for m in body["assigned_not_in_pack"]] == [missing["id"], secret["id"]]
    assert body["assigned_withheld"] == 0

    res = _review(investor, meeting_id)
    body = _ok(res, 200)
    assert [m["document_id"] for m in body["assigned_not_in_pack"]] == [missing["id"]]
    # Both hidden assigned documents count, in the pack or not: the count must not say
    # which hidden document made it into the pack (the audit's finding on #289).
    assert body["assigned_withheld"] == 2
    for hidden in (secret, secret_in_pack):
        assert hidden["title"] not in res.text
        assert hidden["id"] not in res.text


def test_a_replaced_document_is_not_reported_missing(board):
    """Swapping v1 for its latest revision must not make the review ask for v1 back."""
    director, _, _, meeting_id, pack_id = board
    v1 = _intake(director, "Forecast v1", INVESTOR)
    _assign(director, meeting_id, v1["id"])
    v2 = _supersede(director, v1["id"], "Forecast v2", INVESTOR)
    assert [m["document_id"] for m in _ok(_review(director, meeting_id), 200)["assigned_not_in_pack"]] == [v1["id"]]

    v3 = _supersede(director, v2["id"], "Forecast v3", INVESTOR)
    _add(director, pack_id, v3["id"])
    body = _ok(_review(director, meeting_id), 200)
    assert body["assigned_not_in_pack"] == [] and body["stale"] == []


def test_a_hidden_replacement_in_the_pack_is_not_revealed(board):
    """The investor still sees v1 as missing: its absence would say the hidden v2 is packed."""
    director, investor, _, meeting_id, pack_id = board
    v1 = _intake(director, "Pay memo v1", INVESTOR)
    _assign(director, meeting_id, v1["id"])
    hidden = _supersede(director, v1["id"], "HIDDEN_REPLACEMENT_TITLE", CONFIDENTIAL)
    _add(director, pack_id, hidden["id"])

    assert _ok(_review(director, meeting_id), 200)["assigned_not_in_pack"] == []
    res = _review(investor, meeting_id)
    assert [m["document_id"] for m in _ok(res, 200)["assigned_not_in_pack"]] == [v1["id"]]
    assert "HIDDEN_REPLACEMENT_TITLE" not in res.text and hidden["id"] not in res.text


# --- 2b. Agenda items with no document the caller can see --------------------


def test_agenda_items_without_a_visible_document(board):
    director, investor, _, meeting_id, pack_id = board
    linked = _agenda(director, meeting_id, "Financials")
    bare = _agenda(director, meeting_id, "Any other business")
    hidden_link = _agenda(director, meeting_id, "Compensation")
    _add(director, pack_id, _intake(director, "Q4 financials", INVESTOR)["id"], linked["id"])
    secret = _intake(director, "SECRET_LINKED_TITLE", CONFIDENTIAL)
    _add(director, pack_id, secret["id"], hidden_link["id"])

    body = _ok(_review(director, meeting_id), 200)
    assert [a["agenda_item_id"] for a in body["agenda_without_document"]] == [bare["id"]]

    # The investor sees the compensation item as unlinked: over-reporting by design,
    # rather than revealing a hidden link by the flag disappearing.
    res = _review(investor, meeting_id)
    body = _ok(res, 200)
    assert [a["agenda_item_id"] for a in body["agenda_without_document"]] == [bare["id"], hidden_link["id"]]
    assert "SECRET_LINKED_TITLE" not in res.text
    assert secret["id"] not in res.text


# --- 3. Open commitments ------------------------------------------------------


def test_open_commitments_are_listed_with_owner_and_overdue_flag(board):
    director, _, ws, meeting_id, _ = board
    decision = decisions.create_decision(meeting_id, "Raise a bridge", workspace_id=ws)
    owner = board_members.create_member("Ada Owner", board_members.DIRECTOR, workspace_id=ws)
    late = commitments.create_commitment(
        decision.id, "Send the term sheet", owner.id, workspace_id=ws,
        due_date=date.today() - timedelta(days=3),
    )
    later = commitments.create_commitment(
        decision.id, "Hire a CFO", owner.id, workspace_id=ws,
        due_date=date.today() + timedelta(days=30),
    )
    done = commitments.create_commitment(decision.id, "Already done", owner.id, workspace_id=ws)
    # `open` cannot jump to `completed`; the domain requires `in_progress` first.
    started = commitments.record_update(done.id, "started", expected_version=done.version, workspace_id=ws, new_status="in_progress")
    commitments.record_update(done.id, "finished", expected_version=started.version, workspace_id=ws, new_status="completed")

    body = _ok(_review(director, meeting_id), 200)
    by_id = {c["id"]: c for c in body["open_commitments"]}
    assert set(by_id) == {late.id, later.id}
    assert by_id[late.id]["overdue"] is True
    assert by_id[later.id]["overdue"] is False
    assert by_id[late.id]["owner_name"] == "Ada Owner"


def test_the_review_writes_nothing(board):
    """A read: it must leave no audit event behind."""
    director, _, ws, meeting_id, pack_id = board
    _add(director, pack_id, _intake(director, "Deck", INVESTOR)["id"])
    before = _audit_count(ws)
    _ok(_review(director, meeting_id), 200)
    assert _audit_count(ws) == before
