"""Enforces the `integration` marker, which was declared but never enforced.

`pyproject.toml:39` declares the marker. Nothing read it. Every one of the 37 gated
files hand-rolls the same check instead:

    if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
        pytest.skip(..., allow_module_level=True)

---------------------------------------------------------------------------
WHY A HOOK AND NOT MORE OF THE SAME
---------------------------------------------------------------------------
The module-level form gates a whole file, and four tests that need Postgres live in
files that are *mixed* — `test_backend_security_hardening.py` is six tests of which
five are genuinely static (env guards, error-envelope shape, router registration) and
one connects. Applying the module skip there would silently disable five good tests to
gate one, which is almost certainly why those four were left ungated in the first
place.

So the fix has to be per-test, and a per-test marker needs something that reads it.

---------------------------------------------------------------------------
WHAT THIS DOES NOT CHANGE
---------------------------------------------------------------------------
Nothing, for the 37 files that already gate themselves. Measured rather than assumed:
37 files use the marker, 37 carry the module-level env check, and the set difference is
**empty**. Their `pytest.skip(allow_module_level=True)` runs at import and never reaches
collection, so this hook is behaviourally redundant everywhere it already applies.

That redundancy is the reason the discrimination test in `test_conftest_gate.py`
matters: because the hook changes nothing for existing files, watching the four newly
marked tests skip proves nothing that a hook skipping *everything* would not also
produce. The property worth testing is that a DB-free test in the same file still runs.
"""

import os
import time

import psycopg
import pytest
from psycopg.rows import tuple_row

#: A database that is down is found out in 5 seconds, not in psycopg's 130.
os.environ.setdefault("PGCONNECT_TIMEOUT", "5")

#: Set by the gated invocation: `CALLOSUM_RUN_INTEGRATION=1 pytest`.
_ENV = "CALLOSUM_RUN_INTEGRATION"


class _Kept(psycopg.Connection):
    """A superuser connection that goes back on the shelf, clean, instead of being closed.

    Nearly every test sets up and clears away its rows with `psycopg.connect(postgres_dsn)`, and opening
    one is most of what such a statement costs.
    """

    shelf: list["_Kept"] = []

    def close(self) -> None:
        if self in self.shelf:  # closed twice
            return
        try:
            self.rollback()
            self.autocommit = True
            self.execute("DISCARD ALL")  # roles, settings, locks, temporary tables
            self.autocommit = False
        except psycopg.Error:
            super().close()
        else:
            self.shelf.append(self)


_connect = psycopg.connect


def _connect_or_reuse(conninfo: str = "", **options):
    """Only for the plain superuser connection of the set-up helpers; anything else is opened as asked."""
    from callosum.config import settings

    if conninfo != settings().postgres_dsn or options.keys() - {"row_factory"}:
        return _connect(conninfo, **options)
    try:
        conn = _Kept.shelf.pop()
    except IndexError:
        # No remembered plans: DISCARD ALL forgets them on the server only.
        conn = _Kept.connect(conninfo, prepare_threshold=None)
    conn.row_factory = options.get("row_factory", tuple_row)
    return conn


if os.environ.get(_ENV) == "1":
    psycopg.connect = _connect_or_reuse


@pytest.fixture(autouse=True)
def nobody_is_signed_in_for_you(monkeypatch):
    """A developer who runs the app with automatic sign-in would see every "401 when signed out" test fail."""
    monkeypatch.delenv("MERIDIAN_DEV_AUTO_AUTH", raising=False)


@pytest.fixture
def any_role_may_write(monkeypatch):
    """Lifts the write-role gate, for files that test the rules underneath it.

    Clearance ceilings, existence oracles and the leak sweep all need a low-clearance
    WRITER to exercise, and the gate would answer 403 first and make them pass without
    checking anything. The gate itself is covered by `test_write_roles.py`.
    """
    from callosum.identity import ROLE_TO_CLEARANCE
    from meridian import board_members
    from meridian.api import deps

    monkeypatch.setattr(deps, "EDITOR_ROLES", frozenset(ROLE_TO_CLEARANCE))
    monkeypatch.setattr(board_members, "EDITOR_ROLES", board_members.EDITOR_ROLES | {"director"})


@pytest.fixture
def until_blocked():
    """Waits until somebody is waiting for a lock that `conn` holds. A fixed sleep would pass on a
    slow machine before the other thread had asked for anything, and so prove nothing."""
    def wait(conn, seconds: float = 10) -> None:
        deadline = time.monotonic() + seconds
        # `pg_locks`, because `pg_stat_activity` does not change within one transaction.
        while not conn.execute(
            "SELECT 1 FROM pg_locks WHERE NOT granted AND %s = ANY(pg_blocking_pids(pid))", (conn.info.backend_pid,)
        ).fetchone():
            assert time.monotonic() < deadline, "nobody asked for the lock"
            time.sleep(0.02)

    return wait


def pytest_collection_modifyitems(config, items):
    """Skip `integration`-marked tests unless the gate variable is set.

    Deliberately a collection hook rather than a fixture: it applies to any test
    carrying the marker however it was applied — decorator, class-level `pytestmark`, or
    module-level — without each test having to opt in to a fixture that gates it.
    """
    if os.environ.get(_ENV) == "1":
        return
    skip = pytest.mark.skip(reason=f"needs a live Postgres — set {_ENV}=1 to run")
    for item in items:
        # `get_closest_marker`, not `"integration" in item.keywords`: `keywords` is a
        # namespace of node *names* as well as markers, so a class or module literally
        # named `integration` would be gated by its name rather than by its marker. No
        # such name exists today — this is hardening, not a fix — but a gate that can be
        # satisfied by a coincidence of naming is discriminating on the wrong axis, which
        # is the defect this whole file is about.
        if item.get_closest_marker("integration") is not None:
            item.add_marker(skip)
