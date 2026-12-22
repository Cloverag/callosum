import uuid
import pytest
from datetime import datetime, timezone
from meridian import prep, meetings, packs
from meridian.api import main
from fastapi.testclient import TestClient

client = TestClient(main.app)


def test_prep_api_router_registered():
    """Verify prep routes are registered in OpenAPI spec."""
    paths = main.app.openapi()["paths"]
    assert any("/api/meetings/{meeting_id}/readiness" in p for p in paths)
    assert any("/api/meetings/{meeting_id}/agenda-suggestions" in p for p in paths)
    assert any("/api/meetings/{meeting_id}/publish-preread" in p for p in paths)


def test_readiness_names_the_board_count_for_what_it_counts():
    """P5-E option A (#226): the field counts every active board member in the workspace.

    It was `attendee_count`, which claimed a per-meeting attendance the product does not
    model (`rules.md` §2). The old name must not come back on the wire.
    """
    schema = main.app.openapi()["components"]["schemas"]["ReadinessResponse"]["properties"]
    assert "active_board_member_count" in schema
    assert "attendee_count" not in schema
