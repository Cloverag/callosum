"""An open Postgres connection is used again, and never carries one company into another's request."""

import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg

from callosum import store
from callosum.config import settings

pytestmark = pytest.mark.integration

SEEN = """SELECT pg_backend_pid() AS pid, current_setting('app.workspace_id') AS ws,
                 (SELECT array_agg(title) FROM document) AS titles"""


@pytest.fixture(autouse=True)
def nothing_idle(monkeypatch):
    monkeypatch.setattr(store, "_idle", {})
    yield
    for idle in store._idle.values():
        for _, conn in idle:
            conn.close()


@pytest.fixture
def admin():
    with psycopg.connect(settings().postgres_dsn, autocommit=True) as conn:
        yield conn


@pytest.fixture
def two(admin):
    """Two companies with one document each, named after its company."""
    both = [str(uuid.uuid4()) for _ in range(2)]
    for ws in both:
        admin.execute("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, ws, ws))
        admin.execute(
            "INSERT INTO document (title, doc_type, raw_text, content_hash, sensitivity, workspace_id)"
            " VALUES (%s, 'memo', 'x', %s, 1, %s)", (ws, ws, ws))
    yield both
    admin.execute("DELETE FROM document WHERE workspace_id = ANY(%s::uuid[])", (both,))
    admin.execute("DELETE FROM workspace WHERE id = ANY(%s::uuid[])", (both,))


def _seen(ws):
    with store.pg(ws) as conn:
        return conn.execute(SEEN).fetchone()


def test_the_same_connection_shows_each_company_only_its_own(two):
    a, b = two
    rows = [_seen(ws) for ws in (a, b, a)]
    assert len({r["pid"] for r in rows}) == 1, "the connection was not used again"
    assert [r["titles"] for r in rows] == [[a], [b], [a]]


def test_a_rollback_does_not_bring_back_the_company_before(two):
    a, b = two
    _seen(a)
    with store.pg(b) as conn:
        conn.rollback()
        assert conn.execute(SEEN).fetchone()["titles"] == [b]


def test_a_company_chosen_halfway_does_not_stay(two):
    a, b = two
    with store.pg(a) as conn:  # as `create_workspace` does
        conn.execute("SELECT set_config('app.workspace_id', %s, false)", (b,))
    with store.pg() as conn:
        assert conn.execute(SEEN).fetchone()["ws"] == store.DEFAULT_WORKSPACE_ID


def test_a_connection_that_met_an_error_is_not_used_again(two):
    a, _ = two
    before = _seen(a)["pid"]
    with pytest.raises(psycopg.errors.UndefinedTable), store.pg(a) as conn:
        conn.execute("SELECT * FROM no_such_table")
    assert _seen(a)["pid"] != before


def test_a_restarted_database_costs_nobody_a_request(two, admin):
    a, _ = two
    dead = _seen(a)["pid"]
    admin.execute("SELECT pg_terminate_backend(%s, 5000)", (dead,))
    row = _seen(a)
    assert row["pid"] != dead and row["titles"] == [a]


def test_a_connection_that_lay_too_long_is_replaced(two, monkeypatch):
    a, _ = two
    before = _seen(a)["pid"]
    monkeypatch.setattr(store, "IDLE_SECONDS", -1.0)
    assert _seen(a)["pid"] != before


def test_many_at_once_never_share_one_and_few_are_kept(two):
    n = store.KEEP_IDLE + 4
    together = Barrier(n)

    def one(i):
        ws = two[i % 2]
        with store.pg(ws) as conn:
            together.wait(20)
            row = conn.execute(SEEN).fetchone()
        return row["pid"], row["titles"] == [ws]

    with ThreadPoolExecutor(n) as pool:
        found = list(pool.map(one, range(n)))
    assert len({pid for pid, _ in found}) == n and all(right for _, right in found)
    assert len(store._idle[settings().postgres_app_dsn]) == store.KEEP_IDLE


def test_a_column_added_while_it_is_open_breaks_nothing(admin):
    """What a deploy does: migrations run while the old version still answers."""
    table = f"plan_{uuid.uuid4().hex}"
    admin.execute(f"CREATE TABLE {table} (a int)")
    admin.execute(f"GRANT SELECT ON {table} TO callosum_app")
    try:
        for i in range(12):
            if i == 8:
                admin.execute(f"ALTER TABLE {table} ADD COLUMN b int")
            with store.pg() as conn:
                conn.execute(f"SELECT * FROM {table}").fetchall()
    finally:
        admin.execute(f"DROP TABLE {table}")


def test_a_one_trip_read_shows_each_company_only_its_own(two, admin):
    a, b = two
    rows = [store.read(ws, (SEEN, ()))[0].fetchone() for ws in (a, b, a)]
    assert len({r["pid"] for r in rows}) == 1, "the connection was not used again"
    assert [r["titles"] for r in rows] == [[a], [b], [a]]
    admin.execute("SELECT pg_terminate_backend(%s, 5000)", (rows[0]["pid"],))
    assert store.read(b, (SEEN, ()))[0].fetchone()["titles"] == [b]
    with store.pg(a) as conn:  # the same connection, back to transactions
        assert conn.execute(SEEN).fetchone()["titles"] == [a] and not conn.autocommit


def test_a_one_trip_read_cannot_write_and_its_connection_is_not_used_again(two):
    a, _ = two
    before = _seen(a)["pid"]
    with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
        store.read(a, ("DELETE FROM document", ()))
    assert _seen(a) == _seen(a) | {"titles": [a]} and _seen(a)["pid"] != before


def test_a_company_that_cannot_be_set_reads_nothing(two, monkeypatch):
    a, b = two
    _seen(a)  # a connection still set to `a` is waiting
    sent = []
    real = psycopg.Connection.execute

    def execute(conn, query, params=None, **kw):
        if "app.workspace_id" in str(query):
            query = query.replace("app.workspace_id", "no_such_setting")
        cur = real(conn, query, params, **kw)
        sent.append(cur)
        return cur

    monkeypatch.setattr(psycopg.Connection, "execute", execute)
    with pytest.raises(psycopg.errors.UndefinedObject):
        store.read(b, (SEEN, ()))
    assert sent[-1].rowcount == -1, "the query ran although the workspace was not set"
