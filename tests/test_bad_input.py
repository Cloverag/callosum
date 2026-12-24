"""Input the domain cannot store answers 4xx, and never reaches the database.

Fast suite: `store.pg` is replaced, so a case that gets that far fails as a 500.
"""

import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from psycopg.adapt import PyFormat, Transformer

from callosum import store
from callosum.retrieve import Principal
from meridian import meetings
from meridian.api import board_members as board_members_api
from meridian.api import deps, errors
from meridian.api import meetings as meetings_api


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(meetings_api.router)
    app.include_router(board_members_api.router)
    errors.install_exception_handlers(app)
    app.dependency_overrides[deps.current_principal] = lambda: Principal(
        id=uuid.uuid4(), name="Raj", role="founder", clearance=4, workspace_id=str(uuid.uuid4())
    )

    def no_database(*_):
        raise RuntimeError("reached the database")

    monkeypatch.setattr(store, "pg", no_database)
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize("start,end", [
    ("2027-01-05T10:00:00Z", "2027-01-05T11:00:00"),
    ("2027-01-05T10:00:00", "2027-01-05T11:00:00"),
])
def test_a_meeting_time_without_a_time_zone_is_refused(client, start, end):
    times = {"scheduled_start": start, "scheduled_end": end}
    assert client.post("/api/meetings", json={"title": "Q3", **times}).status_code == 422
    patch = {"expected_version": 1, "scheduled_end": "2027-01-05T11:00:00"}
    assert client.patch(f"/api/meetings/{uuid.uuid4()}", json=patch).status_code == 422


@pytest.mark.parametrize("name", ["full_name", "role", "voting"])
def test_a_board_members_required_fields_cannot_be_cleared(client, name):
    response = client.patch(f"/api/board-members/{uuid.uuid4()}", json={"expected_version": 1, name: None})
    assert response.status_code == 422


def test_a_nul_character_is_the_callers_to_fix(client, monkeypatch):
    def store_text(title, **_):
        Transformer().get_dumper(title, PyFormat.TEXT).dump(title)  # what `conn.execute` does

    monkeypatch.setattr(meetings, "create_meeting", store_text)
    response = client.post("/api/meetings", json={"title": "Q3\x00"})
    assert (response.status_code, response.json()["error"]["code"]) == (422, "invalid")


def test_a_new_meetings_importance_is_passed_on(client, monkeypatch):
    seen = {}
    monkeypatch.setattr(
        meetings, "create_meeting",
        lambda title, **given: seen.update(given) or meetings.Meeting(
            **{f: None for f in meetings.Meeting.__dataclass_fields__}
        ),
    )
    client.post("/api/meetings", json={"title": "Q3", "importance": "critical"})
    assert seen["importance"] == "critical"
