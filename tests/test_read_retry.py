"""`store.read` tries another connection when one was lost, and only then. No database."""

import time
from contextlib import nullcontext

import psycopg
import pytest

from callosum import store
from callosum.config import settings


@pytest.mark.parametrize("error,runs", [
    (psycopg.OperationalError, 3),  # the connection is gone: no code from the server
    (psycopg.errors.AdminShutdown, 3),
    (psycopg.errors.DiskFull, 1),
    (psycopg.errors.QueryCanceled, 1),
])
def test_only_a_lost_connection_is_tried_again(monkeypatch, error, runs):
    ran = []

    class _Conn:
        autocommit = False
        pipeline = staticmethod(nullcontext)

        def execute(self, sql, params=None):
            if sql == "SELECT 1":
                ran.append(1)
                raise error("no")

        def close(self):
            pass

    monkeypatch.setattr(store, "register_vector", lambda _conn: None)
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: _Conn())
    monkeypatch.setitem(store._idle, settings().postgres_app_dsn, [(time.monotonic(), _Conn()) for _ in range(2)])
    with pytest.raises(error):
        store.read(None, ("SELECT 1", None))
    assert len(ran) == runs


def test_the_wait_for_a_connection_is_ours_only_if_nobody_chose_one(monkeypatch):
    monkeypatch.delenv("PGCONNECT_TIMEOUT", raising=False)
    assert store.waiting_at_most("postgresql://x/y") == {"connect_timeout": store.CONNECT_SECONDS}
    assert store.waiting_at_most("postgresql://x/y?connect_timeout=3") == {}
    monkeypatch.setenv("PGCONNECT_TIMEOUT", "3")
    assert store.waiting_at_most("postgresql://x/y") == {}
