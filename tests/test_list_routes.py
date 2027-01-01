"""The list routes hand every filter on, and `/page` is not read as an id. No database: the domain is a fake."""

import uuid

import pytest
from fastapi.testclient import TestClient

from callosum import store
from callosum.retrieve import Principal
from meridian import commitments, decisions, documents, minutes, packs
from meridian.api import deps
from meridian.api.main import app

WHO = Principal(id=uuid.uuid4(), name="n", role="director", clearance=2, workspace_id=str(uuid.uuid4()))
ONE = str(uuid.uuid4())


@pytest.fixture
def client():
    app.dependency_overrides[deps.current_principal] = lambda: WHO
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.mark.parametrize("path,domain,name,expected", [
    ("/decisions?brief=true&status=approved&meeting_id=" + ONE, decisions, "list_decisions", {"status": "approved", "brief": True}),
    ("/commitments?brief=true&open_only=true&status=open&meeting_id=" + ONE, commitments, "list_commitments",
     {"open_only": True, "status": "open", "meeting_id": ONE, "brief": True}),
    ("/documents?doc_type=memo&published_in_meeting=" + ONE, documents, "list_documents",
     {"doc_type": "memo", "published_in_meeting": uuid.UUID(ONE)}),
    ("/documents/quarantine?document_id=" + ONE, documents, "list_quarantine", {"document_id": uuid.UUID(ONE)}),
    ("/minutes?brief=true&meeting_id=" + ONE, minutes, "list_minutes_briefs", {}),
    ("/packs?brief=true&status=published&meeting_id=" + ONE, packs, "list_pack_briefs", {"status": "published"}),
    ("/packs?brief=true&document_id=" + ONE, packs, "list_packs", {"document_id": uuid.UUID(ONE)}),
])
def test_a_list_route_hands_its_filters_on(client, monkeypatch, path, domain, name, expected):
    calls = []
    monkeypatch.setattr(domain, name, lambda *a, **k: calls.append((a, k)) or [])
    assert client.get("/api" + path).json() == []
    (args, given), = calls
    assert given | expected == given and given["workspace_id"] == WHO.workspace_id
    assert given.get("clearance", WHO.clearance) == WHO.clearance
    if "meeting_id=" + ONE in path and "meeting_id" not in given:
        assert args == (uuid.UUID(ONE),)


@pytest.mark.parametrize("path", [
    "/decisions/page?status=approved", "/commitments/page?today=2027-01-01&open_only=true", "/documents/page?limit=10",
    "/documents/quarantine/page?limit=10",
])
def test_a_made_up_cursor_is_refused_before_the_database(client, monkeypatch, path):
    monkeypatch.setattr(store, "read", lambda *_a, **_k: pytest.fail("asked the database"))
    assert client.get(f"/api{path}&after=nonsense").status_code == 422
    assert client.get(f"/api{path}&limit=501").status_code == 422
