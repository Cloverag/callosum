"""OIDC session and auth routes (Meridian P3, CP-A/A3 — ADR-009/010/011).

These do **not** talk to Keycloak. The OIDC client is replaced with a stub that
returns claims, because what needs testing is what this codebase does with a validated
token — resolve the subject, refuse an unprovisioned one, and put the right things in
the session. Whether authlib validates a signature correctly is authlib's test suite's
job, and standing up an IdP to re-answer it would make the gated suite slow and
non-deterministic for no coverage gained.

The session-contents tests are the important ones. A cookie that carries a clearance
is a cached authorization, and it keeps being true after the fact stops being.
"""

import os
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import httpx
import psycopg
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.middleware.sessions import SessionMiddleware

from callosum.config import settings
from callosum import identity
from meridian.api import auth
from meridian.api import session as sess

pytestmark = pytest.mark.integration

ISSUER = "https://keycloak.example/realms/meridian"


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)
        conn.commit()


def _provisioned_principal(subject: str) -> str:
    pid = str(uuid.uuid4())
    _admin(
        "INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, %s, %s)",
        (pid, f"OIDC User {pid[:6]}", "director", identity.ROLE_TO_CLEARANCE["director"]),
    )
    _admin(
        "INSERT INTO principal_identity (principal_id, provider, subject) VALUES (%s, %s, %s)",
        (pid, ISSUER, subject),
    )
    return pid


def _cleanup(*principal_ids: str) -> None:
    for pid in principal_ids:
        # `audit_event.actor_principal_id` references `principal(id)` ON DELETE
        # RESTRICT (0016), so a principal who has acted cannot be deleted until
        # their trail is. This teardown takes no workspace, so the delete is
        # scoped by actor rather than by workspace as the other files do —
        # which also covers events this principal wrote in a workspace this
        # test never names. Issue #170.
        _admin("DELETE FROM audit_event WHERE actor_principal_id = %s", (pid,))
        _admin("DELETE FROM principal WHERE id = %s", (pid,))


class _StubClient:
    """Stands in for the authlib client after a successful, validated exchange."""

    def __init__(self, claims: dict | None):
        self._claims = claims

    async def authorize_access_token(self, request):
        return {"userinfo": self._claims} if self._claims is not None else {}

    async def authorize_redirect(self, request, redirect_uri):
        from fastapi.responses import RedirectResponse

        return RedirectResponse(url=f"{ISSUER}/protocol/openid-connect/auth", status_code=302)


def _app(claims: dict | None) -> FastAPI:
    """A minimal app with the auth router and a session, and the OIDC client stubbed."""
    application = FastAPI()
    application.add_middleware(SessionMiddleware, secret_key="test-secret-not-for-use")
    application.include_router(auth.router)

    stub = _StubClient(claims)
    # `_client` is the single place the routes reach for the provider, which is what
    # makes one override enough.
    application.dependency_overrides = {}
    auth._client = lambda request: stub  # type: ignore[assignment]
    return application


@pytest.fixture(autouse=True)
def _restore_client():
    original = auth._client
    yield
    auth._client = original


class TestCallbackEstablishesAnIdentity:
    def test_a_provisioned_subject_logs_in(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = TestClient(_app({"sub": subject, "iss": ISSUER}), follow_redirects=False)
            response = client.get("/auth/callback")
            assert response.status_code == 303

            me = client.get("/auth/me")
            assert me.status_code == 200
            assert me.json()["principal_id"] == pid
        finally:
            _cleanup(pid)

    def test_an_unprovisioned_subject_is_refused_and_provisions_nothing(self):
        """ADR-011. The provider authenticated them; we have no record, and login
        does not create one."""
        subject = f"stranger-{uuid.uuid4()}"
        client = TestClient(_app({"sub": subject, "iss": ISSUER}), follow_redirects=False)

        response = client.get("/auth/callback")
        assert (response.status_code, response.headers["location"]) == (303, "/dashboard?signin=unknown")

        with psycopg.connect(settings().postgres_dsn) as conn:
            n = conn.execute(
                "SELECT count(*) FROM principal_identity WHERE subject = %s", (subject,)
            ).fetchone()[0]
        assert n == 0, "a refused login must not provision an identity"

        # And no session was established.
        assert client.get("/auth/me").status_code == 401

    def test_a_token_without_a_subject_is_refused(self):
        # Every OIDC provider must return `sub`. Its absence means the token is not
        # what we think it is, and continuing would authenticate nobody.
        client = TestClient(_app({"iss": ISSUER}), follow_redirects=False)
        assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=failed"
        assert client.get("/auth/me").status_code == 401

    def test_the_issuer_comes_from_the_token_not_the_configuration(self):
        """The stored `(provider, subject)` must be what the provider asserted.

        A principal provisioned against issuer A must not be reachable by a token
        that claims issuer B, even if configuration happens to name A.
        """
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = TestClient(
                _app({"sub": subject, "iss": "https://attacker.example/realms/x"}),
                follow_redirects=False,
            )
            assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=unknown"
            assert client.get("/auth/me").status_code == 401
        finally:
            _cleanup(pid)


class TestASignInThatGoesWrong:
    """What these routes answer is a page to the browser, so each ends on one and never in JSON."""

    def _trouble(self, monkeypatch, exc):
        async def broken(*_a, **_k):
            raise exc

        for step in ("authorize_access_token", "authorize_redirect", "load_server_metadata"):
            monkeypatch.setattr(_StubClient, step, broken, raising=False)

    def test_the_provider_is_down(self, monkeypatch):
        client = TestClient(_app({}), follow_redirects=False)
        for down in (httpx.ConnectError("refused"), ValueError("not JSON")):
            self._trouble(monkeypatch, down)
            for path in ("/auth/login", "/auth/callback", "/auth/other-account"):
                assert client.get(path).headers["location"] == "/dashboard?signin=down", path

    def test_its_token_is_not_accepted(self, monkeypatch):
        """A clock that is wrong, or a token signed by somebody else."""
        from joserfc.errors import ExpiredTokenError

        self._trouble(monkeypatch, ExpiredTokenError("exp"))
        client = TestClient(_app({}), follow_redirects=False)
        assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=failed"

    def test_it_did_not_finish(self, monkeypatch):
        """Sign in pressed in two tabs, the Back button, or the person said no."""
        from authlib.integrations.starlette_client import OAuthError

        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = _logged_in(subject)
            self._trouble(monkeypatch, OAuthError("mismatching_state", "CSRF Warning!"))
            assert client.get("/auth/callback").headers["location"] == "/"  # they are signed in already
            assert client.get("/auth/me").status_code == 200
            client.post("/auth/logout")
            assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=failed"
        finally:
            _cleanup(pid)

    def test_a_login_without_an_account_ends_the_session_that_was_there(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = _logged_in(subject)
            auth._client = lambda request: _StubClient({"sub": "nobody", "iss": ISSUER})
            assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=unknown"
            assert client.get("/auth/me").status_code == 401
        finally:
            _cleanup(pid)

    def test_another_account_is_asked_for_at_the_provider(self, monkeypatch):
        client = TestClient(_app({}), follow_redirects=False)
        known = {"end_session_endpoint": f"{ISSUER}/logout"}

        async def metadata(self):
            return known

        asked = {}

        async def redirect(self, request, redirect_uri, **extra):
            from fastapi.responses import RedirectResponse
            asked.update(extra)
            return RedirectResponse(ISSUER)

        monkeypatch.setattr(_StubClient, "load_server_metadata", metadata, raising=False)
        monkeypatch.setattr(_StubClient, "authorize_redirect", redirect)
        there = client.get("/auth/other-account").headers["location"]
        assert there.startswith(f"{ISSUER}/logout?client_id=") and "post_logout_redirect_uri=http" in there and "callback" not in there
        known.clear()  # a provider that has no such page lets the person choose
        assert client.get("/auth/other-account").headers["location"] == ISSUER and asked == {"prompt": "select_account"}


class TestWhatTheSessionHolds:
    """The session says who you claim to be. The database says what that lets you do."""

    def test_it_never_holds_a_clearance(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = TestClient(_app({"sub": subject, "iss": ISSUER}), follow_redirects=False)
            client.get("/auth/callback")

            # A clearance in a cookie is a snapshot of an authorization decision that
            # keeps being true after the fact stops being. A demoted director would
            # keep reading confidential material until the session expired.
            raw = client.cookies.get("session") or ""
            assert "clearance" not in raw

            body = client.get("/auth/me").json()
            assert "clearance" not in body
        finally:
            _cleanup(pid)

    def test_login_selects_no_workspace(self):
        """ADR-012: a principal may hold several memberships and must not be guessed
        into one. Selection is A4."""
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = TestClient(_app({"sub": subject, "iss": ISSUER}), follow_redirects=False)
            client.get("/auth/callback")

            body = client.get("/auth/me").json()
            assert body["workspace_id"] is None
            assert body["workspace_selected"] is False
        finally:
            _cleanup(pid)

    def test_logout_clears_everything(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = TestClient(_app({"sub": subject, "iss": ISSUER}), follow_redirects=False)
            client.get("/auth/callback")
            assert client.get("/auth/me").status_code == 200

            assert client.post("/auth/logout").status_code == 200
            assert client.get("/auth/me").status_code == 401
        finally:
            _cleanup(pid)

    def test_me_is_401_without_a_session(self):
        client = TestClient(_app(None), follow_redirects=False)
        assert client.get("/auth/me").status_code == 401


class TestSessionModule:
    """Pure, no HTTP — the read/establish contract."""

    def test_a_partial_session_reads_as_absent(self):
        # A cookie with a principal_id but no provider is not a half-valid login; it
        # is something unexpected, and guessing at its meaning is how an edge case
        # becomes a bypass.
        for partial in (
            {},
            {sess.PRINCIPAL_ID: "x"},
            {sess.PRINCIPAL_ID: "x", sess.PROVIDER: "p"},
            {sess.PROVIDER: "p", sess.SUBJECT: "s"},
        ):
            assert sess.read(partial) is None

    def test_establish_clears_a_previous_workspace_selection(self):
        # A new login is a new session. Carrying a stale selection across one would
        # let a workspace outlive the membership that justified it.
        session = {sess.WORKSPACE_ID: "old-workspace"}
        sess.establish(session, principal_id="p1", provider="i", subject="s")
        assert sess.read(session).workspace_id is None

    def test_clear_empties_unknown_keys_too(self):
        session = {sess.PRINCIPAL_ID: "p", sess.PROVIDER: "i", sess.SUBJECT: "s", "something_else": 1}
        sess.clear(session)
        assert session == {}


# ---------------------------------------------------------------------------
# A4 — workspace selection and per-request authorization (ADR-012)
#
# The session carries an identity and a choice. Everything else is re-derived on
# every request, which is what makes revocation immediate.
# ---------------------------------------------------------------------------

def _workspace(label: str) -> str:
    ws = str(uuid.uuid4())
    _admin(
        "INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)",
        (ws, f"{label}-{ws[:6]}", ws),
    )
    return ws


def _membership(principal_id: str, workspace_id: str, role: str, *, active: bool = True) -> None:
    """`role`, not `clearance` (#166): effective clearance is derived from
    `membership.role` at read time. `test_changing_workspace_changes_the_active_
    authorization` is exactly the shape that broke when this helper hardcoded
    `role='director'` on two memberships distinguished only by stored `clearance`.
    """
    _admin(
        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
        " VALUES (%s, %s, %s, %s, %s)",
        (principal_id, workspace_id, role, identity.ROLE_TO_CLEARANCE[role], active),
    )


def _revoke(principal_id: str, workspace_id: str) -> None:
    _admin(
        "UPDATE membership SET active = false WHERE principal_id = %s AND workspace_id = %s",
        (principal_id, workspace_id),
    )


def _drop_workspaces(*workspace_ids: str) -> None:
    for ws in workspace_ids:
        # `audit_event.workspace_id` is ON DELETE RESTRICT (0016) — same reason as
        # `_cleanup` above, on the other of the two restricting columns. Issue #170.
        _admin("DELETE FROM audit_event WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM membership WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))


def _logged_in(subject: str, claims_issuer: str = ISSUER):
    """A TestClient with an established session."""
    client = TestClient(_app({"sub": subject, "iss": claims_issuer}), follow_redirects=False)
    assert client.get("/auth/callback").status_code == 303
    return client


class TestWorkspaceSelection:
    def test_selecting_a_workspace_you_belong_to_succeeds(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("sel")
        _membership(pid, ws, "director")
        try:
            client = _logged_in(subject)
            response = client.post("/auth/workspace", json={"workspace_id": ws})
            assert response.status_code == 200
            assert response.json()["workspace_id"] == ws
            # Reported from the resolution that just happened, not stored.
            assert response.json()["clearance"] == 3

            assert client.get("/auth/me").json()["workspace_id"] == ws
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)

    def test_a_workspace_you_are_not_a_member_of_is_rejected(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        mine, theirs = _workspace("mine"), _workspace("theirs")
        _membership(pid, mine, "advisor")
        try:
            client = _logged_in(subject)
            response = client.post("/auth/workspace", json={"workspace_id": theirs})
            assert response.status_code == 403
            # And nothing was selected as a side effect of trying.
            assert client.get("/auth/me").json()["workspace_id"] is None
        finally:
            _drop_workspaces(mine, theirs)
            _cleanup(pid)

    def test_a_nonexistent_workspace_is_refused_the_same_way(self):
        """Uniform refusal, otherwise this endpoint is a probe for which workspaces
        exist."""
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = _logged_in(subject)
            r = client.post("/auth/workspace", json={"workspace_id": str(uuid.uuid4())})
            assert r.status_code == 403
            assert r.json()["detail"]["detail"] == "Not available to you."
        finally:
            _cleanup(pid)

    def test_changing_workspace_changes_the_active_authorization(self):
        """The case a cached clearance gets wrong.

        The same principal holds clearance 1 in one workspace and 4 in the other.
        Anything remembered from the first selection would be a lie in the second.
        """
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        low, high = _workspace("low"), _workspace("high")
        _membership(pid, low, "investor")
        _membership(pid, high, "founder")
        try:
            client = _logged_in(subject)

            client.post("/auth/workspace", json={"workspace_id": low})
            assert client.get("/auth/context").json()["clearance"] == 1

            client.post("/auth/workspace", json={"workspace_id": high})
            ctx = client.get("/auth/context").json()
            assert ctx["clearance"] == 4
            assert ctx["workspace_id"] == high
        finally:
            _drop_workspaces(low, high)
            _cleanup(pid)

    def test_a_page_drawn_for_another_company_or_person_is_refused_and_never_chooses(self):
        """The cookie is one for the whole browser: a tab left open on the first company wrote into the second."""
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        first, second = _workspace("first"), _workspace("second")
        for ws in (first, second):
            _membership(pid, ws, "founder")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": second})
            for shown in (f"{pid}/{first}", f"{uuid.uuid4()}/{second}", "nonsense"):
                refused = client.get("/auth/context", headers={"X-Meridian-Shown-For": shown})
                assert (refused.status_code, refused.json()["detail"]["code"]) == (412, "session_changed")
            for right in ({"X-Meridian-Shown-For": f"{pid}/{second}"}, {}):
                assert client.get("/auth/context", headers=right).json()["workspace_id"] == second
        finally:
            _drop_workspaces(first, second)
            _cleanup(pid)

    def test_selection_requires_authentication(self):
        client = TestClient(_app(None), follow_redirects=False)
        assert client.post("/auth/workspace", json={"workspace_id": str(uuid.uuid4())}).status_code == 401

    def test_a_malformed_workspace_id_is_refused(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = _logged_in(subject)
            # Would otherwise reach store.pg() and silently become the Default
            # Workspace — the fail-open default meridian/tenancy.py exists to stop.
            assert client.post("/auth/workspace", json={"workspace_id": "not-a-uuid"}).status_code == 422
        finally:
            _cleanup(pid)


class TestAuthorizationIsDerivedPerRequest:
    def test_revoking_membership_blocks_the_very_next_request(self):
        """No logout, no cache invalidation, no session expiry needed.

        This is the whole reason clearance is not in the cookie.
        """
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("revoke")
        _membership(pid, ws, "founder")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": ws})
            assert client.get("/auth/context").status_code == 200

            _revoke(pid, ws)

            # Same session, same cookie, next request.
            assert client.get("/auth/context").status_code == 403
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)

    def test_a_clearance_change_takes_effect_immediately(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("demote")
        _membership(pid, ws, "founder")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": ws})
            assert client.get("/auth/context").json()["clearance"] == 4

            _admin(
                "UPDATE membership SET role = 'investor' WHERE principal_id = %s AND workspace_id = %s",
                (pid, ws),
            )
            # A demoted director must not keep reading confidential material until
            # their session expires.
            assert client.get("/auth/context").json()["clearance"] == 1
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)

    def test_a_stale_session_cannot_bypass_authorization(self):
        """The cookie survives; the authorization does not.

        Deleting the membership entirely leaves a perfectly valid, correctly signed
        session pointing at a principal who no longer belongs anywhere.
        """
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("stale")
        _membership(pid, ws, "advisor")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": ws})
            cookie = client.cookies.get("session")
            assert cookie and client.get("/auth/context").status_code == 200

            _admin("DELETE FROM membership WHERE principal_id = %s AND workspace_id = %s", (pid, ws))

            # The session still reads — identity is intact — but authorization fails.
            assert client.get("/auth/me").status_code == 200
            assert client.get("/auth/context").status_code == 403
            assert client.cookies.get("session") == cookie, "the cookie was not the thing that changed"
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)

    def test_a_protected_endpoint_refuses_before_a_workspace_is_chosen(self):
        """409, not 401: they are authenticated, they just have not chosen. Telling
        them to log in again would loop."""
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        try:
            client = _logged_in(subject)
            response = client.get("/auth/context")
            assert response.status_code == 409
            assert response.json()["detail"]["code"] == "workspace_not_selected"
        finally:
            _cleanup(pid)

    def test_logging_in_again_clears_a_previous_selection(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("relogin")
        _membership(pid, ws, "advisor")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": ws})
            assert client.get("/auth/me").json()["workspace_id"] == ws

            # A new login is a new session; a selection must not outlive it.
            client.get("/auth/callback")
            assert client.get("/auth/me").json()["workspace_id"] is None
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)


class TestTheSessionStoresNoAuthorization:
    def test_the_cookie_carries_no_clearance_role_or_membership(self):
        subject = f"sub-{uuid.uuid4()}"
        pid = _provisioned_principal(subject)
        ws = _workspace("cookie")
        _membership(pid, ws, "founder")
        try:
            client = _logged_in(subject)
            client.post("/auth/workspace", json={"workspace_id": ws})

            raw = client.cookies.get("session") or ""
            for forbidden in ("clearance", "role", "permission", "membership", "active"):
                assert forbidden not in raw, f"session cookie leaks {forbidden!r}"
        finally:
            _drop_workspaces(ws)
            _cleanup(pid)

    def test_the_session_keys_are_exactly_identity_plus_selection(self):
        # Pins the contract structurally, so a future field cannot be added without
        # this failing and forcing the question.
        session: dict = {}
        sess.establish(session, principal_id="p1", provider="i", subject="s")
        sess.select_workspace(session, str(uuid.uuid4()))
        assert set(session) == {
            sess.PRINCIPAL_ID,
            sess.PROVIDER,
            sess.SUBJECT,
            sess.WORKSPACE_ID,
            sess.CREATED_AT,
        }
