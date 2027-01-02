"""Join by invitation (P6.5-B, ADR-021), through the real routes, database roles and functions.

What matters is who must NOT get in: a forwarded link, an old link, a link whose sender was removed, a
link used twice, and somebody who merely has the right email address.

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.
"""

import os
import threading
import uuid

import psycopg
import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

from fastapi.testclient import TestClient

from callosum import identity, store
from meridian import invitations, workspaces
from meridian.api import auth, limits
from tests.test_workspace_membership_api import (
    ISSUER,
    _admin,
    _admin_fetch,
    _app,
    _member,
    _principal_with_identity,
    _workspace,
    restore_client,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("restore_client")]
__all__ = ["restore_client"]


class _Provider:
    """The login provider, after it has checked who somebody is."""

    asked: dict = {}

    def __init__(self, claims):
        self._claims = claims

    async def authorize_access_token(self, request):
        return {"userinfo": self._claims}

    async def authorize_redirect(self, request, redirect_uri, **extra):
        from fastapi.responses import RedirectResponse

        _Provider.asked = extra
        return RedirectResponse(ISSUER)


class Company:
    def __init__(self, role="founder"):
        self.ws = _workspace("invite")
        self.founder, subject = _principal_with_identity(role)
        _member(self.founder, self.ws, role)
        self.client = TestClient(_app(subject), follow_redirects=False)
        assert self.client.get("/auth/callback").status_code == 303
        assert self.client.post("/auth/workspace", json={"workspace_id": self.ws}).status_code == 200

    def invite(self, email, role="director", name=None):
        made = self.client.post("/api/invitations", json={"name": name or f"Guest {email}", "email": email, "role": role})
        assert made.status_code == 201, made.text
        return made.json()["secret"], made.json()["invitation"]["id"]

    def roles(self):
        rows = _admin_fetch("SELECT principal_id, role, active FROM membership WHERE workspace_id = %s", (self.ws,))
        return {str(r["principal_id"]): (r["role"], r["active"]) for r in rows}


@pytest.fixture
def company():
    """`company(role)`: a company and somebody signed in to it. Clears up everybody who joined one, too."""
    made = []

    def make(role="founder"):
        made.append(Company(role))
        return made[-1]

    yield make
    places = [c.ws for c in made]
    people = [r["principal_id"] for r in _admin_fetch("SELECT principal_id FROM membership WHERE workspace_id = ANY(%s)", (places,))]
    for table in ("audit_event", "invitation", "membership"):
        _admin(f"DELETE FROM {table} WHERE workspace_id = ANY(%s)", (places,))
    _admin("DELETE FROM principal p WHERE id = ANY(%s) AND NOT EXISTS (SELECT 1 FROM membership m WHERE m.principal_id = p.id)", (people,))
    _admin("DELETE FROM workspace WHERE id = ANY(%s)", (places,))


def address():
    return f"{uuid.uuid4().hex[:12]}@example.com"


def arrive(secret, email, *, subject=None, verified=True, press=True):
    """Somebody opens the link, presses Join and signs in as `subject` with `email`."""
    client = TestClient(_app("unused"), follow_redirects=False)
    if press:
        client.post("/auth/invitation/accept", json={"secret": secret})
    auth._client = lambda request: _Provider(
        {"sub": subject or f"sub-{uuid.uuid4()}", "iss": ISSUER, "email": email, "email_verified": verified}
    )
    return client, client.get("/auth/callback")


def people_with(email):
    return _admin_fetch("SELECT id, name, clearance FROM principal WHERE email = %s", (email,))


def test_somebody_invited_joins_and_lands_in_that_company(company):
    c, email = company(), address()
    secret, invitation = c.invite(email.upper(), "director", name="Ada Lovelace")

    offer = TestClient(_app("unused")).post("/auth/invitation", json={"secret": secret}).json()
    assert (offer["name"], offer["role"], offer["email_hint"]) == ("Ada Lovelace", "director", f"{email[0]}…@example.com")
    assert email not in str(offer)
    assert people_with(email) == [], "looking at a link must create nobody"

    client, landed = arrive(secret, email)
    assert (landed.status_code, landed.headers["location"]) == (303, "/")
    here = client.get("/auth/context").json()
    assert (here["name"], here["role"], here["workspace_id"]) == ("Ada Lovelace", "director", c.ws)
    assert here["clearance"] == identity.ROLE_TO_CLEARANCE["director"]

    stored = _admin_fetch("SELECT role, clearance FROM membership WHERE principal_id = %s", (here["principal_id"],))[0]
    assert stored["clearance"] == identity.ROLE_TO_CLEARANCE[stored["role"]]
    trail = _admin_fetch(
        "SELECT aggregate_type, action, payload::text AS payload, actor_principal_id FROM audit_event WHERE workspace_id = %s ORDER BY created_at, id", (c.ws,)
    )
    assert sorted((t["aggregate_type"], t["action"]) for t in trail) == [
        ("invitation", "created"), ("invitation", "status_changed"), ("membership", "created")]
    joined = next(t for t in trail if t["aggregate_type"] == "membership")
    assert c.founder in joined["payload"] and invitation in joined["payload"]
    assert not any(secret in t["payload"] or email in t["payload"] for t in trail)


@pytest.mark.parametrize("email,verified,problem", [
    ("somebody-else@example.com", True, "email"),
    (None, True, "unverified"),
    ("the invited one", False, "unverified"),
    ("the invited one", "true", "unverified"),
    ("the invited one", None, "unverified"),
])
def test_a_link_works_only_for_the_verified_address_it_was_made_for(company, email, verified, problem):
    c, invited = company(), address()
    secret, _ = c.invite(invited)
    client, landed = arrive(secret, invited if email == "the invited one" else email, verified=verified)
    assert landed.headers["location"] == f"/join?problem={problem}"
    assert client.get("/auth/me").status_code == 401
    assert people_with(invited) == [] and len(c.roles()) == 1
    # It is not spent: the right person can still use it.
    assert arrive(secret, invited)[1].headers["location"] == "/"


def test_a_login_without_an_invitation_still_creates_nobody(company):
    c, email = company(), address()
    secret, _ = c.invite(email)
    # The right address, and even the link was looked at. But nobody pressed Join.
    client, refused = arrive(secret, email, press=False)
    assert refused.headers["location"] == "/dashboard?signin=unknown"
    assert people_with(email) == [] and client.get("/auth/me").status_code == 401


def _expire(c, _id):
    _admin("UPDATE invitation SET expires_at = now() - interval '1 second' WHERE id = %s", (_id,))


def _withdraw(c, _id):
    assert c.client.post(f"/api/invitations/{_id}/withdraw").status_code == 200
    assert c.client.post(f"/api/invitations/{_id}/withdraw").status_code == 404


def _remove_sender(c, _id):
    _admin("UPDATE membership SET active = false WHERE principal_id = %s", (c.founder,))


def _demote_sender(c, _id):
    _admin("UPDATE membership SET role = 'exec', clearance = 3 WHERE principal_id = %s", (c.founder,))


@pytest.mark.parametrize("stop", [_expire, _withdraw, _remove_sender, _demote_sender])
def test_a_link_stops_working(company, stop):
    c, email = company(), address()
    secret, _id = c.invite(email)
    stranger = TestClient(_app("unused"), follow_redirects=False)
    stranger.post("/auth/invitation/accept", json={"secret": secret})  # pressed while it still worked
    stop(c, _id)

    auth._client = lambda request: _Provider({"sub": "s-" + email, "iss": ISSUER, "email": email, "email_verified": True})
    assert stranger.get("/auth/callback").headers["location"] == "/join?problem=closed"
    assert people_with(email) == []
    closed = stranger.post("/auth/invitation", json={"secret": secret})
    wrong = stranger.post("/auth/invitation", json={"secret": "x" * 43})
    assert closed.status_code == 404 and closed.json() == wrong.json(), "a dead link must look like a wrong one"


def test_a_link_works_once_and_inviting_again_replaces_it(company):
    c, email = company(), address()
    old, _ = c.invite(email)
    new, _id = c.invite(email, "observer")
    assert arrive(old, email)[1].headers["location"] == "/dashboard?signin=unknown"
    assert [i["id"] for i in c.client.get("/api/invitations").json()] == [_id]
    subject = f"sub-{uuid.uuid4()}"
    assert arrive(new, email, subject=subject)[1].headers["location"] == "/"
    assert c.client.get("/api/invitations").json() == []
    # The same person again, and somebody else who has the same address at the provider.
    assert arrive(new, email, subject=subject, press=True)[1].status_code == 303
    assert len(people_with(email)) == 1


def test_removing_somebody_also_ends_the_link_they_had_not_used(company):
    c, email = company(), address()
    first, _ = c.invite(email)
    client, _ = arrive(first, email)
    person = client.get("/auth/me").json()["principal_id"]
    # Left open by an operator or an older version: the way back in that removal must close.
    spare = invitations._new_secret()
    _admin("INSERT INTO invitation (workspace_id, name, email, role, clearance, secret_hash, invited_by) VALUES (%s, 'G', %s, 'founder', 4, %s, %s)",
           (c.ws, email, spare[1], c.founder))
    workspaces.revoke_membership(person, workspace_id=c.ws, actor_principal_id=c.founder)
    client, landed = arrive(spare[0], email)
    assert landed.headers["location"] == "/dashboard?signin=unknown", "the link was dead before they pressed Join, so this is an ordinary login"
    assert c.roles()[person] == ("director", False)

    # A new invitation is a decision to let them back, in the role it names.
    subject = _admin_fetch("SELECT subject FROM principal_identity WHERE principal_id = %s", (person,))[0]["subject"]
    again, _ = c.invite(email, "observer")
    assert arrive(again, email, subject=subject)[1].headers["location"] == "/"
    assert c.roles()[person] == ("observer", True)


def test_one_person_on_two_boards_is_one_person(company):
    a, b, email, subject = company(), company(), address(), f"sub-{uuid.uuid4()}"
    arrive(a.invite(email, "director")[0], email, subject=subject)
    client, landed = arrive(b.invite(email, "investor")[0], email, subject=subject)
    assert landed.headers["location"] == "/"
    here = client.get("/auth/context").json()
    assert (here["workspace_id"], here["role"]) == (b.ws, "investor")
    assert a.roles()[here["principal_id"]] == ("director", True), "the other company is as it was"


def test_a_new_login_with_a_known_address_does_not_become_that_person(company):
    """Addresses are given to new people. Linking on one would open every board of the first."""
    a, b, email = company(), company(), address()
    arrive(a.invite(email, "founder")[0], email, subject="first-" + email)
    client, landed = arrive(b.invite(email, "observer")[0], email, subject="second-" + email)
    assert landed.headers["location"] == "/join?problem=known"
    assert client.get("/auth/me").status_code == 401
    assert len(b.roles()) == 1


def test_an_old_link_does_not_change_the_role_somebody_has(company):
    c, email, subject = company(), address(), f"sub-{uuid.uuid4()}"
    secret, _ = c.invite(email, "admin")
    person = str(uuid.uuid4())
    _admin("INSERT INTO principal (id, name, email, role, clearance) VALUES (%s, 'X', %s, 'observer', 0)", (person, email))
    _admin("INSERT INTO principal_identity (principal_id, provider, subject) VALUES (%s, %s, %s)", (person, ISSUER, subject))
    _member(person, c.ws, "observer")
    client, landed = arrive(secret, email, subject=subject)
    assert landed.headers["location"] == "/" and client.get("/auth/context").json()["role"] == "observer"
    assert arrive(secret, email, subject=subject)[0].get("/auth/context").status_code == 409, "the link is spent"


@pytest.mark.parametrize("role,status", [("founder", 201), ("admin", 201), ("exec", 403), ("director", 403), ("observer", 403)])
def test_only_founders_and_admins_invite(company, role, status):
    c = company(role)
    body = {"name": "Guest", "email": address(), "role": "observer"}
    assert c.client.post("/api/invitations", json=body).status_code == status
    assert c.client.get("/api/invitations").status_code == (200 if status == 201 else 403)
    assert c.client.post(f"/api/invitations/{uuid.uuid4()}/withdraw").status_code == (404 if status == 201 else 403)


@pytest.mark.parametrize("change", [
    {"email": "no-at-sign"}, {"email": "two words@example.com"}, {"email": "@example.com"}, {"email": "a@"},
    {"role": "king"}, {"name": "  "}, {"name": "Two\nlines"}, {"clearance": 4}, {"expires_at": "2099-01-01"},
])
def test_what_an_invitation_does_not_take(company, change):
    c = company()
    body = {"name": "Guest", "email": address(), "role": "observer"} | change
    assert c.client.post("/api/invitations", json=body).status_code == 422
    assert c.client.get("/api/invitations").json() == []


def test_nobody_is_invited_twice_or_under_a_name_that_is_taken(company):
    c, email = company(), address()
    arrive(c.invite(email, name="Ada")[0], email)
    for body in ({"name": "Other", "email": email, "role": "admin"}, {"name": " ada ", "email": address(), "role": "admin"}):
        assert c.client.post("/api/invitations", json=body).status_code == 409


def test_another_company_neither_sees_nor_ends_an_invitation(company):
    a, b = company(), company()
    secret, _id = a.invite(address())
    assert b.client.get("/api/invitations").json() == []
    assert b.client.post(f"/api/invitations/{_id}/withdraw").status_code == 404
    assert invitations.look(secret).role == "director"


def test_ten_uses_of_one_link_at_once_make_one_person(company):
    c, email = company(), address()
    secret, _ = c.invite(email)
    done, gate = [], threading.Barrier(10)

    def use(n):
        gate.wait()
        done.append(invitations.accept(secret, provider=ISSUER, subject=f"{email}-{n}", email=email).outcome)

    threads = [threading.Thread(target=use, args=(n,)) for n in range(10)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(done) == ["closed"] * 9 + ["joined"]
    assert len(people_with(email)) == 1 and len(c.roles()) == 2


def test_removing_the_sender_and_using_the_link_at_once_never_deadlocks(company):
    for _ in range(5):
        c, email = company(), address()
        other, _ = _principal_with_identity("founder")
        _member(other, c.ws, "founder")
        secret, _ = c.invite(email)
        out, gate = {}, threading.Barrier(2)

        def remove():
            gate.wait()
            out["removed"] = workspaces.revoke_membership(c.founder, workspace_id=c.ws, actor_principal_id=other).active

        def use():
            gate.wait()
            out["used"] = invitations.accept(secret, provider=ISSUER, subject=email, email=email).outcome

        threads = [threading.Thread(target=f) for f in (remove, use)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        assert out["removed"] is False and out["used"] in ("joined", "closed")
        assert len(people_with(email)) == (out["used"] == "joined")


def test_the_join_asks_the_provider_to_sign_in_afresh(company):
    c = company()
    client = TestClient(_app("unused"), follow_redirects=False)
    auth._client = lambda request: _Provider({})
    client.get("/auth/login")
    assert _Provider.asked == {}
    email = address()
    secret = c.invite(email)[0]
    client.post("/auth/invitation/accept", json={"secret": secret})
    client.get("/auth/login?join=true")
    assert _Provider.asked == {"prompt": "login"}
    # Said yes to, and left. Whoever signs in next in this browser is not caught by it.
    client.get("/auth/login")
    auth._client = lambda request: _Provider({"sub": "x", "iss": ISSUER, "email": email, "email_verified": True})
    assert client.get("/auth/callback").headers["location"] == "/dashboard?signin=unknown" and people_with(email) == []


def test_opening_links_is_limited(monkeypatch):
    from meridian.api import main

    monkeypatch.delenv("MERIDIAN_RATE_LIMIT_OFF", raising=False)
    limits.reset()
    client = TestClient(main.app)
    answers = {client.post("/auth/invitation", json={"secret": "x" * 43}).status_code for _ in range(31)}
    limits.reset()
    assert answers == {404, 429}


class TestTheFirstFounder:
    @pytest.fixture
    def name(self):
        name = f"New company {uuid.uuid4()}"
        yield name
        for ws in _admin_fetch("SELECT id FROM workspace WHERE name = %s", (name,)):
            people = _admin_fetch("SELECT principal_id FROM membership WHERE workspace_id = %s", (ws["id"],))
            for table in ("audit_event", "invitation", "membership"):
                _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (ws["id"],))
            for p in people:
                _admin("DELETE FROM principal WHERE id = %s", (p["principal_id"],))
            _admin("DELETE FROM workspace WHERE id = %s", (ws["id"],))

    def test_joins_a_company_that_has_nobody_and_only_then(self, name):
        email = address()
        wrong = invitations.invite_first_founder(name, "Ada", "mistyped@example.com")
        right = invitations.invite_first_founder(name, "Ada", email)
        assert len(_admin_fetch("SELECT 1 FROM workspace WHERE name = %s", (name,))) == 1
        with pytest.raises(invitations.InvitationNotFoundError):
            invitations.look(wrong)
        client, landed = arrive(right, email)
        assert landed.headers["location"] == "/"
        here = client.get("/auth/context").json()
        assert (here["role"], here["clearance"]) == ("founder", 4)

        # Asked for again, it is a new company: this one has somebody.
        invitations.invite_first_founder(name, "Eve", address())
        assert len(_admin_fetch("SELECT 1 FROM workspace WHERE name = %s", (name,))) == 2

    @pytest.mark.parametrize("terminal", [True, False])
    def test_the_command_shows_the_link_to_a_person_and_never_to_a_log(self, monkeypatch, capsys, terminal):
        made = []
        monkeypatch.setattr(invitations, "invite_first_founder", lambda *who: made.append(who) or "s3cret")
        monkeypatch.setattr("sys.argv", ["invitations", "Aster", "Ada", "ada@example.com", "--site", "https://x.example/"])
        monkeypatch.setattr("sys.stdout.isatty", lambda: terminal)
        if terminal:
            invitations.main()
            assert "https://x.example/join#s3cret" in capsys.readouterr().out
        else:
            with pytest.raises(SystemExit):
                invitations.main()
            assert made == [] and "s3cret" not in "".join(capsys.readouterr())

    def test_an_operators_link_is_dead_once_somebody_is_there(self, company):
        c = company()
        secret, digest = invitations._new_secret()
        _admin("INSERT INTO invitation (workspace_id, name, email, role, clearance, secret_hash) VALUES (%s, 'E', 'eve@example.com', 'founder', 4, %s)", (c.ws, digest))
        assert invitations.accept(secret, provider=ISSUER, subject="eve", email="eve@example.com").outcome == "closed"


class TestWhatTheRuntimeRoleMayNotDo:
    """The application could be tricked or have a bug. These are the database's own refusals."""

    def _refused(self, ws, sql, params=()):
        with pytest.raises(psycopg.errors.InsufficientPrivilege), store.pg(ws) as conn:
            conn.execute(sql, params)

    def test_it_cannot_read_a_hash_choose_an_expiry_or_make_people(self, company):
        c = company()
        _, _id = c.invite(address())
        self._refused(c.ws, "SELECT secret_hash FROM invitation")
        self._refused(c.ws, "SELECT * FROM usable_invitation('x')")
        self._refused(c.ws, "UPDATE invitation SET expires_at = now() + interval '9 years'")
        self._refused(c.ws, "UPDATE invitation SET role = 'founder'")
        self._refused(c.ws, "DELETE FROM invitation")
        self._refused(c.ws, "INSERT INTO principal (name, role, clearance) VALUES ('x', 'founder', 4)")
        self._refused(c.ws, "INSERT INTO principal_identity (principal_id, provider, subject) VALUES (%s, 'p', 's')", (c.founder,))

    def test_it_cannot_invite_in_nobodys_name_or_for_another_company(self, company):
        a, b = company(), company()
        row = "INSERT INTO invitation (workspace_id, name, email, role, clearance, secret_hash, invited_by) VALUES (%s, 'x', 'x@example.com', 'founder', 4, %s, %s)"
        digest = invitations._new_secret()[1]
        self._refused(a.ws, row, (a.ws, digest, None))
        self._refused(a.ws, row, (b.ws, digest, b.founder))
        with pytest.raises(psycopg.errors.ForeignKeyViolation), store.pg(a.ws) as conn:
            conn.execute(row, (a.ws, digest, b.founder))

    def test_a_closed_invitation_cannot_be_opened_again(self, company):
        c = company()
        _, _id = c.invite(address())
        c.client.post(f"/api/invitations/{_id}/withdraw")
        with store.pg(c.ws) as conn:
            assert conn.execute("UPDATE invitation SET status = 'open', closed_at = NULL WHERE id = %s", (_id,)).rowcount == 0

    def test_nobody_else_may_call_the_functions(self):
        rows = _admin_fetch(
            """
            SELECT p.proname, has_function_privilege('public', p.oid, 'EXECUTE') AS everybody,
                   has_function_privilege('callosum_app', p.oid, 'EXECUTE') AS app, p.prosecdef, p.proconfig
              FROM pg_proc p WHERE p.proname IN ('usable_invitation', 'look_at_invitation', 'accept_invitation')
            """
        )
        assert {r["proname"]: r["app"] for r in rows} == {
            "usable_invitation": False, "look_at_invitation": True, "accept_invitation": True}
        assert all(not r["everybody"] and r["prosecdef"] and r["proconfig"] == ["search_path=public, pg_temp"] for r in rows)


def test_two_open_invitations_cannot_carry_one_name(company):
    c = company()
    first = address()
    c.invite(first, name="Sam Lee")
    again = c.client.post("/api/invitations", json={"name": " sam lee", "email": address(), "role": "director"})
    assert again.status_code == 409 and "already invited" in again.text
    c.invite(first, name="Sam Lee")  # the same person once more
