"""Who may change board records: founders, admins and execs.

Directors may also vote and record a position for their own seat, and report on work they own.
Advisors, investors, observers and every public-demo session read. Decided by Devguru as
co-maintainer on 2026-12-22 and, for the work, 2027-01-02.
"""

from __future__ import annotations

import os
import uuid

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from callosum.identity import ROLE_TO_CLEARANCE
from callosum.retrieve import Principal
from meridian import profiles
from meridian.api import auth, deps, limits
from meridian.api import session as sess

READ_ONLY = ("director", "advisor", "investor", "observer")
EDITORS = ("founder", "admin", "exec")

#: Write routes that do not use the editor rule, and why.
EXEMPT = {
    ("POST", "/auth/logout"): "own session",
    ("POST", "/auth/workspace"): "own session",
    ("POST", "/auth/demo/select"): "own session",
    ("POST", "/auth/invitation"): "a read, by somebody with no account yet",
    ("POST", "/auth/invitation/accept"): "own session",
    ("POST", "/api/ask"): "a read",
    ("POST", "/workspaces"): "the caller becomes its founder",
    ("POST", "/api/membership"): "membership has its own approval rules",
    ("POST", "/api/membership/requests/{request_id}/approve"): "founders and admins only, in the domain",
    ("POST", "/api/membership/requests/{request_id}/reject"): "founders and admins only, in the domain",
    ("POST", "/api/membership/{principal_id}/revoke"): "founders and admins, or yourself, in the domain",
    ("PATCH", "/api/profile"): "own profile",
    ("POST", "/api/resolutions/{resolution_id}/vote"): "current_voter",
    ("POST", "/api/decisions/{decision_id}/stance"): "current_voter",
    ("POST", "/api/commitments/{commitment_id}/updates"): "current_voter",
}


def _request(method: str, path: str = "/api/meetings", session: dict | None = None, headers=()) -> Request:
    return Request({
        "type": "http", "method": method, "path": path, "query_string": b"",
        "headers": [(k.encode(), v.encode()) for k, v in headers],
        "client": ("172.18.0.5", 1234), "session": session or {},
    })


def _principal(role: str) -> Principal:
    return Principal(
        id=uuid.uuid4(), name=role, role=role, clearance=ROLE_TO_CLEARANCE[role],
        workspace_id=str(uuid.uuid4()),
    )


def _calls(dependant) -> set:
    out = {dependant.call}
    for d in dependant.dependencies:
        out |= _calls(d)
    return out


def test_every_write_route_applies_the_editor_rule_or_is_listed_here():
    from meridian.api.main import app

    # Newer FastAPI keeps an included router as one entry instead of copying its routes.
    routes = [
        r for entry in app.routes
        for r in (entry.original_router.routes if hasattr(entry, "original_router") else [entry])
    ]
    writes = {}
    for route in routes:
        for method in getattr(route, "methods", None) or ():
            if method not in deps._SAFE_METHODS and hasattr(route, "dependant"):
                writes[(method, route.path)] = _calls(route.dependant)
    assert len(writes) > 30, "the walk found almost no write routes"
    ungated = {k for k, calls in writes.items() if deps.current_principal not in calls}
    assert ungated == set(EXEMPT)
    voters = {k for k, why in EXEMPT.items() if why == "current_voter"}
    assert all(deps.current_voter in writes[k] for k in voters)


@pytest.mark.parametrize("role", READ_ONLY)
@pytest.mark.parametrize("method", ["POST", "PATCH", "PUT", "DELETE"])
def test_read_only_roles_cannot_write(role, method):
    with pytest.raises(HTTPException) as exc:
        deps.current_principal(_request(method), _principal(role))
    assert exc.value.status_code == 403


@pytest.mark.parametrize("role", READ_ONLY)
def test_read_only_roles_can_still_read(role):
    assert deps.current_principal(_request("GET"), _principal(role)).role == role


@pytest.mark.parametrize("role", EDITORS)
def test_editors_can_write(role):
    assert deps.current_principal(_request("POST"), _principal(role)).role == role


def test_every_known_role_is_decided():
    assert set(READ_ONLY) | set(EDITORS) == set(ROLE_TO_CLEARANCE)
    assert deps.EDITOR_ROLES == set(EDITORS)


@pytest.mark.parametrize("role", ["advisor", "investor", "observer"])
def test_only_editors_and_directors_may_vote(role):
    with pytest.raises(HTTPException):
        deps.current_voter(_principal(role))
    assert deps.current_voter(_principal("director"))


def _session(provider: str) -> dict:
    s: dict = {}
    sess.establish(s, principal_id=str(uuid.uuid4()), provider=provider, subject="x")
    return s


@pytest.mark.parametrize("role", sorted(ROLE_TO_CLEARANCE))
@pytest.mark.parametrize("provider", ["https://idp.example", deps.DEMO_PROVIDER])
def test_the_session_tells_the_ui_who_may_edit(role, provider, monkeypatch):
    person = profiles.PersonProfile(name=role, job_title=None, time_zone=None)
    monkeypatch.setattr(auth.profiles, "read", lambda **_: (None, person))
    current = sess.read(_session(provider))
    told = auth.context(_principal(role), current)
    assert told["can_edit"] is (role in EDITORS and provider != deps.DEMO_PROVIDER)
    assert told["can_edit_self"] is (provider != deps.DEMO_PROVIDER)


@pytest.mark.parametrize("path", ["/api/meetings", "/workspaces", "/api/membership"])
def test_a_demo_session_cannot_change_anything(path):
    with pytest.raises(HTTPException) as exc:
        deps.current_session(_request("POST", path, _session(deps.DEMO_PROVIDER)))
    assert exc.value.status_code == 403
    assert deps.current_session(_request("POST", path, _session("https://idp.example")))


@pytest.mark.parametrize("method,path", [("GET", "/api/meetings"), ("POST", "/api/ask"), ("POST", "/auth/workspace")])
def test_a_demo_session_can_still_read_and_ask(method, path):
    assert deps.current_session(_request(method, path, _session(deps.DEMO_PROVIDER)))


def test_visitors_behind_a_trusted_proxy_are_told_apart(monkeypatch):
    one = _request("POST", headers=[("x-forwarded-for", "203.0.113.7, 10.0.0.1")])
    monkeypatch.delenv("MERIDIAN_TRUST_PROXY", raising=False)
    assert limits.client_ip(one) == "172.18.0.5", "the header is ignored unless trusted"
    monkeypatch.setenv("MERIDIAN_TRUST_PROXY", "true")
    assert limits.client_ip(one) == "203.0.113.7"
    assert limits.client_ip(_request("POST")) == "172.18.0.5"


def test_idle_rate_limit_buckets_are_dropped(monkeypatch):
    monkeypatch.setattr(limits, "_MAX_BUCKETS", 2)
    limits.reset()
    for i in range(3):
        limits.allow(f"ip{i}", limit=5, window_s=60, now=0.0)
    limits.allow("fresh", limit=5, window_s=60, now=100.0)
    assert set(limits._hits) == {"fresh"}
    limits.reset()


# --- Against the real stores -------------------------------------------------


@pytest.fixture
def board():
    """One workspace with a proposed decision, a draft resolution, and a linked director."""
    import psycopg

    from callosum.config import settings
    from meridian import board_members, decisions, meetings, resolutions

    def admin(sql, params=()):
        with psycopg.connect(settings().postgres_dsn) as conn:
            conn.execute(sql, params)

    ws, pid = str(uuid.uuid4()), str(uuid.uuid4())
    admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"roles-{ws[:6]}", ws))
    admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, 'Dee Rector', 'director', 3)", (pid,))
    admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
        " VALUES (%s, %s, 'director', 3, true)", (pid, ws),
    )
    try:
        mine = board_members.create_member("Dee Rector", "director", workspace_id=ws, principal_id=pid)
        other = board_members.create_member("Someone Else", "director", workspace_id=ws)
        meeting = meetings.create_meeting("Q4", workspace_id=ws)
        decision = decisions.create_decision(meeting.id, "Hire a CFO", workspace_id=ws)
        resolution = resolutions.create_resolution(decision.id, "Resolved", "That we hire.", workspace_id=ws)
        yield ws, pid, mine, other, decision, resolution
    finally:
        for table in ("audit_event", "resolution_vote", "resolution", "decision_stance", "decision",
                      "board_member", "meeting", "membership"):
            admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
        admin("DELETE FROM principal WHERE id = %s", (pid,))
        admin("DELETE FROM workspace WHERE id = %s", (ws,))


@pytest.mark.integration
def test_a_director_votes_and_takes_a_position_only_for_their_own_seat(board):
    from meridian import board_members, decisions, resolutions

    ws, pid, mine, other, decision, resolution = board
    assert resolutions.record_vote(resolution.id, mine.id, "for", workspace_id=ws, actor_principal_id=pid)
    assert decisions.record_stance(decision.id, "Dee Rector", "SUPPORTED", workspace_id=ws, actor_principal_id=pid)

    with pytest.raises(board_members.ActingForMemberDenied):
        resolutions.record_vote(resolution.id, other.id, "for", workspace_id=ws, actor_principal_id=pid)
    with pytest.raises(board_members.ActingForMemberDenied):
        decisions.record_stance(decision.id, "Someone Else", "OPPOSED", workspace_id=ws, actor_principal_id=pid)
