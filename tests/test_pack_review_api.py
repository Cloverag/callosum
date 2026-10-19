"""The pack review: gaps between what a meeting holds and what its pack says (P5, CP5C).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.

Definitions are the ones approved on #226. The review reports a gap between two recorded
facts and never infers what a board should have, so each test builds both facts and
asserts the gap, not a count taken from a fixture.

**The withholding tests assert against the raw response body.** A title reaching an
unexpected key is what a field-by-field assertion misses (`tests/test_meeting_material.py`
makes the same choice), so each hidden document has a title unique enough to grep for and
the probe is `needle not in res.text`. Needles are the title, the id and, for a
successor, the id the document row would have carried before `0024` redacted it.

Harness mirrors `tests/test_meeting_material.py`.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from datetime import date, timedelta

import psycopg
import psycopg.rows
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

pytestmark = pytest.mark.integration

ISSUER = "https://keycloak.example/realms/meridian"

PUBLIC = 0
INVESTOR = 1
INTERNAL = 2
CONFIDENTIAL = 3


# --- Harness (mirrors tests/test_meeting_material.py) ------------------------


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)
        conn.commit()


def _admin_rows(sql: str, params: tuple = ()) -> list[dict]:
    with psycopg.connect(settings().postgres_dsn, row_factory=psycopg.rows.dict_row) as conn:
        return conn.execute(sql, params).fetchall()


class _StubClient:
    def __init__(self, claims):
        self._claims = claims

    async def authorize_access_token(self, request):
        return {"userinfo": self._claims}


@pytest.fixture(autouse=True)
def mock_llm_embed(monkeypatch):
    """Deterministic 1024-dim embeddings, so intake never reaches a provider."""

    def _deterministic_embed(texts: list[str], input_type: str = "document") -> list[list[float]]:
        vectors = []
        for t in texts:
            seed = int(hashlib.md5(t.encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF
            vectors.append([0.001 * ((i + int(seed * 100)) % 10 + 1) for i in range(1024)])
        return vectors

    monkeypatch.setattr(llm, "embed", _deterministic_embed)


@pytest.fixture(autouse=True)
def stub_extraction(monkeypatch):
    """Stub the extractor. Supersession calls intake, and intake extracts per chunk."""
    from callosum import extract
    from callosum.ontology import FailureReason, RelationType

    def _fake_extract(chunk_text: str):
        quote = chunk_text[: min(40, len(chunk_text))]
        rel = extract.Relationship(
            source="Test Source",
            type=RelationType.PROPOSED,
            target="Test Target",
            evidence=quote,
            confidence=0.9,
        )
        failure = extract.Failure(
            source="Bad Source",
            relation="PROPOSED",
            target="Bad Target",
            quote="a quote that is not in the chunk",
            confidence=0.5,
            reason=FailureReason.QUOTE_NOT_FOUND,
            detail="stubbed failure",
        )
        return extract.VerifiedExtraction(entities=[], relationships=[rel], spans={0: (0, len(quote))}, failures=[failure])

    monkeypatch.setattr(extract, "extract", _fake_extract)


@pytest.fixture
def restore_client():
    original = auth._client
    yield
    auth._client = original


def _app(subject: str) -> FastAPI:
    application = FastAPI()
    application.add_middleware(SessionMiddleware, secret_key="test-secret-not-for-use")
    application.include_router(auth.router)
    application.include_router(documents_api.router)
    application.include_router(meetings_api.router)
    application.include_router(packs_api.router)
    application.include_router(agenda_api.router)
    application.include_router(prep_api.router)
    errors.install_exception_handlers(application)
    auth._client = lambda request: _StubClient({"sub": subject, "iss": ISSUER})  # type: ignore[assignment]
    return application


def _workspace(label: str) -> str:
    ws = str(uuid.uuid4())
    _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"{label}-{ws[:6]}", ws))
    return ws


def _principal_with_identity(subject: str, role: str) -> str:
    pid = str(uuid.uuid4())
    _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, %s, %s)", (pid, f"User {pid[:6]}", role, identity.ROLE_TO_CLEARANCE[role]))
    _admin("INSERT INTO principal_identity (principal_id, provider, subject) VALUES (%s, %s, %s)", (pid, ISSUER, subject))
    return pid


def _member(principal_id: str, workspace_id: str, role: str) -> None:
    """`role`, not `clearance` (#166): effective clearance is derived from
    `membership.role` at read time. This file's two-reader (`_signed_in`/`_joins`)
    withholding tests are exactly the shape that broke when both readers hardcoded
    `role='director'` while only their stored `clearance` differed.
    """
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, %s, %s, true)",
        (principal_id, workspace_id, role, identity.ROLE_TO_CLEARANCE[role]),
    )


def _cleanup(principal_ids: list[str], workspace_ids: list[str]) -> None:
    for ws in workspace_ids:
        _admin("DELETE FROM audit_event WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM commitment WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM decision WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM board_member WHERE workspace_id = %s", (ws,))
        # Items reference documents ON DELETE RESTRICT, so packs go before documents.
        _admin("DELETE FROM board_pack WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM agenda_item WHERE workspace_id = %s", (ws,))
        # Before the documents: `meeting_document` cascades from both parents, but the
        # meeting itself has to go before the workspace can.
        _admin("DELETE FROM meeting_document WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM meeting WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM extraction_failure WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM proposed_change WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM chunk WHERE workspace_id = %s", (ws,))
        # The chain must be broken before the rows go, or the self-FK refuses the delete
        # for every document that some other revision still names.
        _admin("UPDATE document SET superseded_by_id = NULL WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM document WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM membership WHERE workspace_id = %s", (ws,))
    for pid in principal_ids:
        _admin("DELETE FROM principal WHERE id = %s", (pid,))
    for ws in workspace_ids:
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))


def _client(subject: str, workspace_id: str | None) -> TestClient:
    client = TestClient(_app(subject), follow_redirects=False)
    assert client.get("/auth/callback").status_code == 303
    if workspace_id is not None:
        assert client.post("/auth/workspace", json={"workspace_id": workspace_id}).status_code == 200
    return client


def _signed_in(label: str, role: str) -> tuple[TestClient, str, str]:
    subject = f"sub-{uuid.uuid4()}"
    pid = _principal_with_identity(subject, role)
    ws = _workspace(label)
    _member(pid, ws, role)
    return _client(subject, ws), pid, ws


def _joins(ws: str, role: str) -> tuple[TestClient, str]:
    """A second signed-in principal in an EXISTING workspace, at a different role.

    Every withholding test needs two readers of one chain. The principal is returned so
    the caller can hand it to the *same* `_cleanup` as the first: a principal who has
    authored a document cannot be deleted before that document is, and
    `document_authored_by_fkey` refuses rather than cascading. Cleaning them separately
    is what the first draft of this file did, and all five two-reader tests failed on it.
    """
    subject = f"sub-{uuid.uuid4()}"
    pid = _principal_with_identity(subject, role)
    _member(pid, ws, role)
    return _client(subject, ws), pid


def _intake(client: TestClient, title: str, text: str, sensitivity: int) -> dict:
    res = client.post(
        "/api/documents/intake",
        json={"title": title, "doc_type": "memo", "raw_text": text, "sensitivity": sensitivity},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _meeting(client: TestClient, title: str = "Q3 Board Meeting") -> str:
    res = client.post("/api/meetings", json={"title": title})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _assign(client: TestClient, meeting_id: str, document_id: str):
    return client.post(f"/api/meetings/{meeting_id}/material", json={"document_id": document_id})


def _material(client: TestClient, meeting_id: str):
    return client.get(f"/api/meetings/{meeting_id}/material")


# --- Scene builders ----------------------------------------------------------


def _review(client: TestClient, meeting_id: str):
    return client.get(f"/api/meetings/{meeting_id}/pack-review")


def _pack(client: TestClient, meeting_id: str) -> str:
    res = client.post("/api/packs", json={"meeting_id": meeting_id, "title": "Pre-read"})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _pack_add(client: TestClient, pack_id: str, document_id: str, agenda_item_id: str | None = None) -> dict:
    body = {"document_id": document_id}
    if agenda_item_id:
        body["agenda_item_id"] = agenda_item_id
    res = client.post(f"/api/packs/{pack_id}/items", json=body)
    assert res.status_code == 201, res.text
    return res.json()


def _agenda(client: TestClient, meeting_id: str, title: str) -> str:
    res = client.post("/api/agenda", json={"meeting_id": meeting_id, "title": title})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _supersede(client: TestClient, old_id: str, title: str, sensitivity: int) -> dict:
    res = client.post(
        f"/api/documents/{old_id}/supersede",
        json={"title": title, "doc_type": "memo", "raw_text": f"{title} body", "sensitivity": sensitivity},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _assign(client: TestClient, meeting_id: str, document_id: str) -> None:
    res = client.post(f"/api/meetings/{meeting_id}/material", json={"document_id": document_id})
    assert res.status_code == 201, res.text


def _decision_and_member(ws: str, meeting_id: str, name: str = "Ada Owner") -> tuple[str, str]:
    decision = decisions.create_decision(meeting_id, "Adopt the plan", workspace_id=ws)
    member = board_members.create_member(name, "director", workspace_id=ws)
    return decision.id, member.id


def _fresh(label: str = "review"):
    """A workspace with a director and an investor, and an empty meeting."""
    high, high_pid, ws = _signed_in(label, "director")
    low, low_pid = _joins(ws, "investor")
    return high, low, ws, [high_pid, low_pid], _meeting(high)


# --- No pack, empty pack ------------------------------------------------------


class TestNoPackAndEmptyStates:
    def test_a_meeting_with_no_pack_says_so_and_lists_nothing_about_one(self, restore_client):
        high, low, ws, pids, meeting = _fresh("nopack")
        try:
            # Material and an agenda item exist, and still nothing is reported against a
            # pack that does not exist: "missing from the pack" has no pack to be missing from.
            doc = _intake(high, "Assigned but no pack", "Some text.", INVESTOR)
            _assign(high, meeting, doc["id"])
            _agenda(high, meeting, "Opening")

            body = _review(low, meeting).json()
            assert body["pack"] is None
            assert body["stale_items"] == [] and body["stale_withheld"] == 0
            assert body["unpacked_assigned"] == [] and body["unpacked_assigned_withheld"] == 0
            assert body["unlinked_agenda_items"] == []
        finally:
            _cleanup(pids, [ws])

    def test_commitments_do_not_depend_on_a_pack(self, restore_client):
        high, _low, ws, pids, meeting = _fresh("nopack_commit")
        try:
            decision_id, member_id = _decision_and_member(ws, meeting)
            commitments.create_commitment(decision_id, "File the return", member_id, workspace_id=ws)

            body = _review(high, meeting).json()
            assert body["pack"] is None
            assert [c["title"] for c in body["unresolved_commitments"]] == ["File the return"]
        finally:
            _cleanup(pids, [ws])

    def test_an_empty_pack_on_an_empty_meeting_reports_no_gaps(self, restore_client):
        high, _low, ws, pids, meeting = _fresh("empty")
        try:
            pack_id = _pack(high, meeting)
            body = _review(high, meeting).json()
            assert body["pack"]["id"] == pack_id
            assert body["pack"]["status"] == "draft" and body["pack"]["version_no"] == 1
            assert body["stale_items"] == [] and body["stale_withheld"] == 0
            assert body["unpacked_assigned"] == [] and body["unpacked_assigned_withheld"] == 0
            assert body["unlinked_agenda_items"] == []
            assert body["unresolved_commitments"] == []
        finally:
            _cleanup(pids, [ws])

    def test_a_fully_linked_pack_reports_no_gaps(self, restore_client):
        high, _low, ws, pids, meeting = _fresh("clean")
        try:
            doc = _intake(high, "Financials", "Numbers.", INVESTOR)
            _assign(high, meeting, doc["id"])
            item = _agenda(high, meeting, "Finance")
            pack_id = _pack(high, meeting)
            _pack_add(high, pack_id, doc["id"], item)

            body = _review(high, meeting).json()
            assert body["stale_items"] == [] and body["unpacked_assigned"] == []
            assert body["unlinked_agenda_items"] == []
        finally:
            _cleanup(pids, [ws])

    def test_the_latest_pack_by_version_is_the_one_reviewed(self, restore_client):
        high, _low, ws, pids, meeting = _fresh("latest")
        try:
            doc = _intake(high, "In the old pack only", "Text.", INVESTOR)
            old = _pack(high, meeting)
            _pack_add(high, old, doc["id"])
            published = high.post(f"/api/packs/{old}/publish", json={"expected_version": high.get(f"/api/packs/{old}").json()["version"]})
            assert published.status_code == 200, published.text
            replacement = high.post(f"/api/packs/{old}/supersede", json={"expected_version": published.json()["version"], "new_title": "v2"})
            assert replacement.status_code == 201, replacement.text
            new_id = replacement.json()["replacement"]["id"]

            body = _review(high, meeting).json()
            assert body["pack"]["id"] == new_id and body["pack"]["version_no"] == 2
        finally:
            _cleanup(pids, [ws])

    def test_an_unknown_meeting_is_a_404(self, restore_client):
        high, _low, ws, pids, _meeting = _fresh("unknown")
        try:
            assert _review(high, str(uuid.uuid4())).status_code == 404
        finally:
            _cleanup(pids, [ws])

    def test_a_meeting_in_another_workspace_is_a_404(self, restore_client):
        _high, _low, ws, pids, meeting = _fresh("tenant_a")
        other, other_pid, other_ws = _signed_in("tenant_b", "director")
        try:
            assert _review(other, meeting).status_code == 404
        finally:
            _cleanup(pids + [other_pid], [ws, other_ws])


# --- 1. Stale material --------------------------------------------------------


class TestStaleMaterial:
    def test_a_readable_successor_is_reported_with_its_title_and_revision(self, restore_client):
        high, low, ws, pids, meeting = _fresh("stale")
        try:
            old = _intake(high, "Budget v1", "Budget one.", INVESTOR)
            new = _supersede(high, old["id"], "Budget v2", INVESTOR)
            pack_id = _pack(high, meeting)
            item = _pack_add(high, pack_id, old["id"])

            body = _review(low, meeting).json()
            assert body["stale_withheld"] == 0
            assert body["stale_items"] == [
                {
                    "pack_item_id": item["id"],
                    "document_id": old["id"],
                    "title": "Budget v1",
                    "revision": 1,
                    "successor_id": new["id"],
                    "successor_title": "Budget v2",
                    "successor_revision": 2,
                }
            ]
        finally:
            _cleanup(pids, [ws])

    def test_a_hidden_successor_is_a_count_and_never_a_title_or_an_id(self, restore_client):
        """Leak probe. The successor is CONFIDENTIAL; the caller is an investor."""
        high, low, ws, pids, meeting = _fresh("stale_hidden")
        try:
            old = _intake(high, "Budget v1", "Budget one.", INVESTOR)
            hidden = _supersede(high, old["id"], "ZZ-HIDDEN-SUCCESSOR-TITLE", CONFIDENTIAL)
            pack_id = _pack(high, meeting)
            _pack_add(high, pack_id, old["id"])

            res = _review(low, meeting)
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["stale_items"] == []
            assert body["stale_withheld"] == 1
            for needle in ("ZZ-HIDDEN-SUCCESSOR-TITLE", hidden["id"]):
                assert needle not in res.text

            # The same pack, read by someone cleared for the successor, names it.
            seen = _review(high, meeting).json()
            assert seen["stale_withheld"] == 0
            assert [s["successor_id"] for s in seen["stale_items"]] == [hidden["id"]]
        finally:
            _cleanup(pids, [ws])

    def test_an_item_the_caller_cannot_read_is_not_counted_as_stale_for_them(self, restore_client):
        """The count is of readable items with a hidden successor, so a hidden item in the
        pack adds nothing here; it is already in the pack's own withheld count."""
        high, low, ws, pids, meeting = _fresh("stale_item_hidden")
        try:
            secret = _intake(high, "ZZ-HIDDEN-ITEM-TITLE", "Secret text.", CONFIDENTIAL)
            _supersede(high, secret["id"], "ZZ-HIDDEN-ITEM-v2", CONFIDENTIAL)
            pack_id = _pack(high, meeting)
            _pack_add(high, pack_id, secret["id"])

            res = _review(low, meeting)
            body = res.json()
            assert body["stale_items"] == [] and body["stale_withheld"] == 0
            assert "ZZ-HIDDEN-ITEM" not in res.text and secret["id"] not in res.text
        finally:
            _cleanup(pids, [ws])


# --- 2a. Assigned but not in the pack -----------------------------------------


class TestAssignedButNotPacked:
    def test_an_assigned_document_with_no_pack_item_is_listed(self, restore_client):
        high, low, ws, pids, meeting = _fresh("unpacked")
        try:
            packed = _intake(high, "Packed", "Packed text.", INVESTOR)
            left_out = _intake(high, "Left out", "Left out text.", INVESTOR)
            for d in (packed, left_out):
                _assign(high, meeting, d["id"])
            _pack_add(high, _pack(high, meeting), packed["id"])

            body = _review(low, meeting).json()
            assert [d["id"] for d in body["unpacked_assigned"]] == [left_out["id"]]
            assert body["unpacked_assigned"][0]["title"] == "Left out"
            assert body["unpacked_assigned_withheld"] == 0
        finally:
            _cleanup(pids, [ws])

    def test_a_hidden_assigned_document_is_a_count_and_never_a_title_or_an_id(self, restore_client):
        """Leak probe. The document is CONFIDENTIAL; the caller is an investor."""
        high, low, ws, pids, meeting = _fresh("unpacked_hidden")
        try:
            secret = _intake(high, "ZZ-HIDDEN-ASSIGNED-TITLE", "Secret assigned text.", CONFIDENTIAL)
            _assign(high, meeting, secret["id"])
            _pack(high, meeting)

            res = _review(low, meeting)
            body = res.json()
            assert body["unpacked_assigned"] == []
            assert body["unpacked_assigned_withheld"] == 1
            assert "ZZ-HIDDEN-ASSIGNED-TITLE" not in res.text and secret["id"] not in res.text

            seen = _review(high, meeting).json()
            assert [d["id"] for d in seen["unpacked_assigned"]] == [secret["id"]]
            assert seen["unpacked_assigned_withheld"] == 0
        finally:
            _cleanup(pids, [ws])

    def test_a_hidden_assigned_document_that_is_in_the_pack_is_not_counted(self, restore_client):
        """It is not missing from the pack, so the count must not claim it is."""
        high, low, ws, pids, meeting = _fresh("unpacked_packed")
        try:
            secret = _intake(high, "ZZ-PACKED-SECRET", "Secret text.", CONFIDENTIAL)
            _assign(high, meeting, secret["id"])
            _pack_add(high, _pack(high, meeting), secret["id"])

            body = _review(low, meeting).json()
            assert body["unpacked_assigned_withheld"] == 0
        finally:
            _cleanup(pids, [ws])


# --- 2b. Agenda items with no document you can see linked ----------------------


class TestUnlinkedAgenda:
    def test_an_agenda_item_with_no_linked_document_is_listed_in_agenda_order(self, restore_client):
        high, low, ws, pids, meeting = _fresh("unlinked")
        try:
            doc = _intake(high, "Finance deck", "Numbers.", INVESTOR)
            linked = _agenda(high, meeting, "Finance")
            aob = _agenda(high, meeting, "Any other business")
            _pack_add(high, _pack(high, meeting), doc["id"], linked)

            body = _review(low, meeting).json()
            assert [(a["id"], a["title"], a["position"]) for a in body["unlinked_agenda_items"]] == [
                (aob, "Any other business", 2)
            ]
        finally:
            _cleanup(pids, [ws])

    def test_an_item_whose_only_document_is_hidden_reads_as_unlinked_without_a_count(self, restore_client):
        """Over-reports for the low caller by design: a flag that vanished when a hidden
        document was linked would itself reveal that document. No count is offered either."""
        high, low, ws, pids, meeting = _fresh("unlinked_hidden")
        try:
            secret = _intake(high, "ZZ-HIDDEN-LINKED-TITLE", "Secret text.", CONFIDENTIAL)
            item = _agenda(high, meeting, "Board strategy")
            _pack_add(high, _pack(high, meeting), secret["id"], item)

            res = _review(low, meeting)
            body = res.json()
            assert [a["id"] for a in body["unlinked_agenda_items"]] == [item]
            assert "ZZ-HIDDEN-LINKED-TITLE" not in res.text and secret["id"] not in res.text

            assert _review(high, meeting).json()["unlinked_agenda_items"] == []
        finally:
            _cleanup(pids, [ws])


# --- 3. Unresolved commitments -------------------------------------------------


class TestUnresolvedCommitments:
    def test_only_open_work_is_listed_workspace_wide_with_an_overdue_flag(self, restore_client):
        high, low, ws, pids, meeting = _fresh("commit")
        try:
            # A decision from ANOTHER meeting: commitments are workspace-wide.
            other_meeting = _meeting(high, "Earlier meeting")
            decision_id, member_id = _decision_and_member(ws, other_meeting)
            today = date.today()
            past, future = today - timedelta(days=3), today + timedelta(days=30)

            def make(title, due, status="open"):
                c = commitments.create_commitment(decision_id, title, member_id, workspace_id=ws, due_date=due)
                if status != "open":
                    _admin("UPDATE commitment SET status = %s WHERE id = %s", (status, c.id))
                return c.id

            make("open overdue", past)
            make("blocked overdue", past, "blocked")
            make("in progress future", future, "in_progress")
            make("open undated", None)
            make("done", past, "completed")
            make("dropped", past, "cancelled")

            body = _review(low, meeting).json()
            rows = {c["title"]: c for c in body["unresolved_commitments"]}
            assert set(rows) == {"open overdue", "blocked overdue", "in progress future", "open undated"}
            assert {t: c["overdue"] for t, c in rows.items()} == {
                "open overdue": True,
                "blocked overdue": True,
                "in progress future": False,
                "open undated": False,
            }
            assert rows["open overdue"]["owner_name"] == "Ada Owner"
            assert rows["open overdue"]["decision_id"] == decision_id
            assert rows["open undated"]["due_date"] is None
            assert "resolution_id" not in str(body["unresolved_commitments"])
        finally:
            _cleanup(pids, [ws])

    def test_a_commitment_in_another_workspace_is_not_listed(self, restore_client):
        high, _low, ws, pids, meeting = _fresh("commit_a")
        other, other_pid, other_ws = _signed_in("commit_b", "director")
        try:
            other_meeting = _meeting(other)
            decision_id, member_id = _decision_and_member(other_ws, other_meeting)
            commitments.create_commitment(decision_id, "Not yours", member_id, workspace_id=other_ws)

            assert _review(high, meeting).json()["unresolved_commitments"] == []
        finally:
            _cleanup(pids + [other_pid], [ws, other_ws])


# --- The caller's authority comes from the session, nowhere else ---------------


class TestAuthority:
    def test_a_client_supplied_clearance_is_ignored(self, restore_client):
        high, low, ws, pids, meeting = _fresh("authority")
        try:
            secret = _intake(high, "ZZ-QUERY-SECRET", "Secret text.", CONFIDENTIAL)
            _assign(high, meeting, secret["id"])
            _pack(high, meeting)

            res = low.get(f"/api/meetings/{meeting}/pack-review", params={"clearance": 4, "workspace_id": str(uuid.uuid4())})
            body = res.json()
            assert body["unpacked_assigned"] == [] and body["unpacked_assigned_withheld"] == 1
            assert "ZZ-QUERY-SECRET" not in res.text
        finally:
            _cleanup(pids, [ws])
