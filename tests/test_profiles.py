"""Company and personal profiles (P6.5-C, P6.5-D, P6.5-F), through the real routes and the real database roles.

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.
"""

import os

import psycopg
import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

from callosum import store
from meridian import files
from meridian.api import documents as documents_api
from tests.test_workspace_membership_api import (
    _admin_fetch,
    _cleanup,
    _member,
    _principal_with_identity,
    _signed_in,
    restore_client,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("restore_client")]
__all__ = ["restore_client"]


@pytest.fixture
def signed_in():
    """`signed_in(role)` gives a client, its principal id and its workspace, and clears up after."""
    people, places = [], []

    def make(role="founder"):
        client, pid, ws = _signed_in("profile", role=role)
        client.app.include_router(documents_api.router)
        people.append(pid)
        places.append(ws)
        return client, pid, ws

    yield make
    _cleanup(people, places)


def _trail(ws, kind):
    return _admin_fetch(
        "SELECT payload FROM audit_event WHERE workspace_id = %s AND aggregate_type = %s ORDER BY created_at", (ws, kind)
    )


def test_a_founder_describes_the_company_and_everybody_there_reads_it(signed_in):
    client, _, ws = signed_in()
    assert client.get("/auth/context").json()["company"]["default_sensitivity"] is None

    saved = client.patch("/api/company", json={
        "expected_version": 1, "name": " Aster ", "stage": "seed", "industry": "Logistics",
        "time_zone": "Asia/Calcutta", "board_meets": "quarterly", "default_sensitivity": 2,
    })
    assert saved.status_code == 200, saved.text
    assert client.get("/auth/context").json()["company"] == saved.json() == {
        "name": "Aster", "stage": "seed", "industry": "Logistics", "time_zone": "Asia/Calcutta",
        "board_meets": "quarterly", "default_sensitivity": 2, "reminder_days": 7, "version": 2,
    }
    # The old value is kept, and a field that was sent as it was is not a change.
    client.patch("/api/company", json={"expected_version": 2, "stage": "seed", "default_sensitivity": 3})
    assert _trail(ws, "company")[-1]["payload"] == {"default_sensitivity": {"from": 2, "to": 3}}


def test_saving_the_same_again_changes_nothing(signed_in):
    client, _, ws = signed_in()
    assert client.patch("/api/company", json={"expected_version": 1, "stage": None}).json()["version"] == 1
    assert client.patch("/api/profile", json={"job_title": None}).status_code == 200
    assert _trail(ws, "company") == _trail(ws, "person") == []


def test_the_second_of_two_people_saving_the_company_is_told(signed_in):
    client, _, _ = signed_in()
    assert client.patch("/api/company", json={"expected_version": 1, "stage": "seed"}).status_code == 200
    late = client.patch("/api/company", json={"expected_version": 1, "stage": "later"})
    assert (late.status_code, late.json()["error"]["code"]) == (409, "stale_resource")
    assert client.get("/auth/context").json()["company"]["stage"] == "seed"


@pytest.mark.parametrize("role", ["exec", "director", "advisor", "investor", "observer"])
def test_only_founders_and_admins_change_the_company_and_everybody_changes_themselves(signed_in, role):
    client, pid, _ = signed_in(role)
    assert client.patch("/api/company", json={"expected_version": 1, "default_sensitivity": 0}).status_code == 403
    assert client.patch("/api/profile", json={"job_title": "Partner"}).status_code == 200
    assert _admin_fetch("SELECT job_title FROM principal WHERE id = %s", (pid,))[0]["job_title"] == "Partner"


@pytest.mark.parametrize("path,body", [
    ("/api/company", {"expected_version": 1, "name": None}),
    ("/api/company", {"expected_version": 1, "name": "  "}),
    ("/api/company", {"expected_version": 1, "stage": "unicorn"}),
    ("/api/company", {"expected_version": 1, "default_sensitivity": 4}),
    ("/api/company", {"expected_version": 1, "time_zone": "Mars/Base"}),
    ("/api/profile", {"name": None}),
    ("/api/profile", {"name": "Two\nlines"}),
    ("/api/profile", {"time_zone": "Mars/Base"}),
    ("/api/profile", {"role": "founder"}),
    ("/api/profile", {"clearance": 4}),
])
def test_what_a_profile_does_not_take(signed_in, path, body):
    client, _, _ = signed_in()
    assert client.patch(path, json=body).status_code == 422


def test_a_new_name_is_seen_in_the_trail_and_cannot_be_somebody_elses(signed_in):
    client, pid, ws = signed_in("director")
    other, _ = _principal_with_identity()
    _member(other, ws)
    try:
        theirs = _admin_fetch("SELECT name FROM principal WHERE id = %s", (other,))[0]["name"]
        was = _admin_fetch("SELECT name FROM principal WHERE id = %s", (pid,))[0]["name"]
        taken = client.patch("/api/profile", json={"name": f" {theirs.upper()} "})
        assert taken.status_code == 409, "records would show one person's approvals as another's"
        assert client.patch("/api/profile", json={"name": "Dana Osei"}).json()["name"] == "Dana Osei"
        assert _trail(ws, "person")[0]["payload"] == {"name": {"from": was, "to": "Dana Osei"}}
    finally:
        _cleanup([other], [])


def test_people_shows_the_job_title_and_the_time_zone(signed_in):
    client, _, _ = signed_in()
    client.patch("/api/profile", json={"job_title": "CEO", "time_zone": "Europe/Paris"})
    [person] = client.get("/api/membership").json()
    assert (person["job_title"], person["time_zone"]) == ("CEO", "Europe/Paris")


@pytest.mark.parametrize("statement", [
    "UPDATE principal SET role = 'founder'",
    "UPDATE principal SET clearance = 4",
    "UPDATE principal SET email = 'x@example.com'",
    "UPDATE workspace SET external_id = 'x'",
    "INSERT INTO workspace (name) VALUES ('x')",
    "DELETE FROM workspace",
    "DELETE FROM principal",
])
def test_the_runtime_role_got_these_columns_back_and_nothing_else(statement):
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
        conn.execute(statement)


def test_the_runtime_role_cannot_reach_another_company_or_its_people(signed_in):
    _, pid, ws = signed_in()
    with store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
        assert conn.execute("UPDATE workspace SET stage = 'later' WHERE id = %s", (ws,)).rowcount == 0
        assert conn.execute("UPDATE principal SET name = 'x' WHERE id = %s", (pid,)).rowcount == 0


def test_a_file_is_read_and_not_kept(signed_in):
    client, _, ws = signed_in("exec")
    read = client.post("/api/documents/read-file?kind=txt", content=b"The board met.")
    assert read.status_code == 200
    assert read.json() == {"text": "The board met.", "pages_without_text": [], "has_pictures": False}
    assert read.headers["cache-control"] == "no-store"
    assert _admin_fetch("SELECT 1 FROM document WHERE workspace_id = %s", (ws,)) == []


def test_a_file_that_cannot_be_read_says_why(signed_in, monkeypatch):
    client, _, _ = signed_in()
    broken = client.post("/api/documents/read-file?kind=pdf", content=b"not a pdf")
    assert broken.status_code == 422 and "could not be opened" in broken.json()["error"]["detail"]
    assert client.post("/api/documents/read-file?kind=exe", content=b"x").status_code == 422
    monkeypatch.setattr(files, "MAX_BYTES", 10)
    large = client.post("/api/documents/read-file?kind=txt", content=b"x" * 11)
    assert large.status_code == 413 and "10 MB" in large.text


def test_a_reader_may_not_use_the_file_reader(signed_in):
    client, _, _ = signed_in("director")
    assert client.post("/api/documents/read-file?kind=txt", content=b"x").status_code == 403
