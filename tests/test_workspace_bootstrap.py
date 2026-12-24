"""Workspace bootstrap and membership grant/revoke (P4 criterion 1, #166 step 5).

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest -m integration``.

The boundary, not the happy path — issue #166 comment 5530505507 lists the required
tests A through H; each is named after the letter it corresponds to there.
"""

import os
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from psycopg.rows import dict_row

from callosum import identity, store
from callosum.config import settings
from meridian import audit, workspaces

pytestmark = pytest.mark.integration


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn, row_factory=dict_row) as conn:
        conn.execute(sql, params)
        conn.commit()


def _admin_fetch(sql: str, params: tuple = ()) -> list:
    with psycopg.connect(settings().postgres_dsn, row_factory=dict_row) as conn:
        return conn.execute(sql, params).fetchall()


def _principal(role: str = "director", clearance: int | None = None, name: str = "Test Principal") -> str:
    """A `principal` row via the admin connection. `callosum_app` cannot write this
    table (see `test_the_app_connection_cannot_insert_into_workspace_directly`'s
    sibling restriction on `principal` — 0013), so every fixture in this file goes
    through here, the same as `test_minutes_api.py`'s `_principal_with_identity`.

    `clearance` defaults to the role-mapped value (`identity.ROLE_TO_CLEARANCE`),
    not a hand-written number paired with `role` and hoped to agree with it — #181
    applied the same fix to 57 fixtures across 26 files after a hand-paired
    role/clearance literal drifted silently (#182 catalogues 15 that still do, in
    files this rewrite did not touch). Pass `clearance` explicitly only to
    construct a DELIBERATELY disagreeing row, which is a real thing this file needs
    once — `test_revoking_a_higher_clearance_member_is_denied` seeds one directly
    through `_admin` rather than through this helper, because a disagreeing row is
    exactly what that test is for and this default must not quietly launder it back
    into agreement.
    """
    pid = str(uuid.uuid4())
    resolved_clearance = clearance if clearance is not None else identity.ROLE_TO_CLEARANCE[role]
    _admin(
        "INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, %s, %s)",
        (pid, name, role, resolved_clearance),
    )
    return pid


def _cleanup(*, workspace_ids: list = (), principal_ids: list = ()) -> None:
    """Skips falsy ids.

    Every test below assigns its workspace/principal ids inside `try` and cleans up
    in `finally`, with the name initialised to `None` beforehand. If the creation
    call itself raises, an uninitialised name would turn `finally`'s own
    `NameError` into the reported failure instead of the real one — initialising to
    `None` avoids the `NameError`, and skipping falsy ids here is what makes that
    safe to do without cleanup itself failing on a `None`.
    """
    for ws in workspace_ids:
        if not ws:
            continue
        _admin("DELETE FROM audit_event WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM membership WHERE workspace_id = %s", (ws,))
        _admin("DELETE FROM workspace WHERE id = %s", (ws,))
    for pid in principal_ids:
        if not pid:
            continue
        _admin("DELETE FROM principal WHERE id = %s", (pid,))


class TestBootstrap:
    def test_creating_a_workspace_yields_exactly_one_founder_membership(self):
        """A. The count, not just existence — a second row would be silent over-grant."""
        founder = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Boundary Test WS", None, founder)

            rows = _admin_fetch("SELECT * FROM membership WHERE workspace_id = %s", (ws,))
            assert len(rows) == 1
            assert rows[0]["principal_id"] == uuid.UUID(founder)
            assert rows[0]["role"] == "founder"
            assert rows[0]["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])

    def test_the_bootstrap_itself_is_audited(self):
        """Step 6 is 'audit writes on every membership mutation,' and bootstrap is
        the first membership mutation there is. `test_every_mutation_is_audited`
        (in `TestGrantAndRevoke`) filters on a GRANTED member's `aggregate_id` and
        never looks at the founder's own event — the one `create_workspace` itself
        writes. This is the one place that gets checked.
        """
        founder = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Audited Bootstrap", None, founder)
            events = _admin_fetch(
                "SELECT action, actor_principal_id, payload FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s",
                (ws, founder),
            )
            assert len(events) == 1
            assert events[0]["action"] == "created"
            assert str(events[0]["actor_principal_id"]) == founder
            assert events[0]["payload"]["role"] == "founder"
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])

    def test_the_function_has_no_workspace_id_parameter(self):
        """B. Structural, against `pg_proc` — so adding a parameter later fails this
        test rather than only being caught if someone happens to read the SQL.
        """
        rows = _admin_fetch(
            """
            SELECT p.proargnames, p.proargtypes
              FROM pg_proc p
             WHERE p.proname = 'create_workspace_with_founder'
            """
        )
        assert len(rows) == 1
        argnames = rows[0]["proargnames"]
        assert argnames == ["p_name", "p_external_id", "p_principal_id"]
        assert not any("workspace" in str(n).lower() and "id" in str(n).lower() for n in argnames)

    def test_public_holds_no_execute_on_the_bootstrap_function(self):
        """Structural, same family as B. Postgres grants function EXECUTE to PUBLIC
        by DEFAULT (unlike tables, which start with nothing granted) — so the
        `REVOKE ALL ... FROM PUBLIC` in 0029 is load-bearing, not redundant. This
        pins it against the catalogue so the next reader cannot mistake it for
        belt-and-braces and remove it. `callosum_app` must still hold EXECUTE, or
        the route this exists for stops working entirely.
        """
        rows = _admin_fetch(
            """
            SELECT has_function_privilege('public', 'create_workspace_with_founder(text,text,uuid)', 'EXECUTE') AS public_can,
                   has_function_privilege('callosum_app', 'create_workspace_with_founder(text,text,uuid)', 'EXECUTE') AS app_can
            """
        )
        assert rows[0]["public_can"] is False
        assert rows[0]["app_can"] is True

    def test_the_function_is_security_definer_owned_by_a_bypassrls_role(self):
        """Structural, same family as B. This is the property the whole design
        rests on: a `SECURITY DEFINER` function owned by a role WITHOUT
        `rolbypassrls` would still exist, still be granted, and would silently
        fail against `workspace`/`membership`'s `FORCE ROW LEVEL SECURITY` instead
        of bypassing it — a failure that would look like a bug in the route, not a
        misconfigured migration. `CREATE FUNCTION` takes its owner from whoever
        executes the migration, which nothing else in this suite checks.
        """
        rows = _admin_fetch(
            """
            SELECT p.prosecdef, r.rolbypassrls
              FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
             WHERE p.proname = 'create_workspace_with_founder'
            """
        )
        assert len(rows) == 1
        assert rows[0]["prosecdef"] is True
        assert rows[0]["rolbypassrls"] is True

    def test_the_app_connection_cannot_insert_into_workspace_directly(self):
        """C. `workspace` stays fully revoked; only the SECURITY DEFINER function may write it."""
        with store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(
                    "INSERT INTO workspace (name, external_id) VALUES ('nope', %s)",
                    (f"nope-{uuid.uuid4()}",),
                )

    def test_the_app_connection_cannot_insert_a_membership_outside_the_selected_workspace(self):
        """D. RLS WITH CHECK, not the grant — 0029 gives `callosum_app` INSERT on
        `membership` in general; the tenant policy is what stops it naming a
        DIFFERENT workspace than the one its session is scoped to.
        """
        founder = _principal()
        target = _principal()
        other_founder = _principal()  # captured, not inlined — see the note in test G
        mine = theirs = None
        try:
            mine = workspaces.create_workspace("Mine", None, founder)
            theirs = workspaces.create_workspace("Theirs", None, other_founder)

            with store.pg(mine) as conn:
                with pytest.raises(psycopg.errors.InsufficientPrivilege) as exc_info:
                    conn.execute(
                        "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
                        " VALUES (%s, %s, 'founder', 4, true)",
                        (target, theirs),
                    )
                assert "row-level security" in str(exc_info.value).lower()
        finally:
            _cleanup(workspace_ids=[mine, theirs], principal_ids=[founder, target, other_founder])

    def test_the_app_connection_cannot_update_a_membership_outside_the_selected_workspace(self):
        """D's UPDATE-side twin, and not a formality — it fails a DIFFERENT way.

        0029 grants `callosum_app` UPDATE on `membership` as well as INSERT, and
        nothing else in the suite pins the UPDATE side of that grant. INSERT's
        WITH CHECK REFUSES a mismatched row outright (`InsufficientPrivilege`,
        proven above). UPDATE's USING clause instead FILTERS: a cross-workspace
        `UPDATE ... WHERE ...` simply matches zero rows and raises nothing at
        all. A silent no-op is worse than a refusal — a caller cannot tell it
        apart from success without checking `rowcount`, which nothing forces
        them to do.
        """
        founder = _principal()
        target = _principal()
        mine = theirs = None
        try:
            mine = workspaces.create_workspace("Mine Update", None, founder)
            theirs = workspaces.create_workspace("Theirs Update", None, target)

            with store.pg(mine) as conn:
                cur = conn.execute(
                    "UPDATE membership SET active = false WHERE principal_id = %s AND workspace_id = %s",
                    (target, theirs),
                )
                assert cur.rowcount == 0

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (target, theirs),
            )[0]
            assert row["active"] is True
        finally:
            _cleanup(workspace_ids=[mine, theirs], principal_ids=[founder, target])

    def test_a_failed_creation_leaves_no_orphan_workspace_or_membership(self):
        """H. `p_principal_id` that does not exist: the membership INSERT violates
        its FK, and `pytest.raises` below is the actual proof this test provides.

        The two `assert ... == []` are a regression guard, not evidence of the
        current design — an earlier version of this docstring described them as
        proof, and that claim does not survive checking. Postgres rolls back a
        failed statement regardless of how well the function inside it is written,
        and a single `SELECT` calling a FUNCTION (never a PROCEDURE) cannot COMMIT
        partway through — there is no version of this function, reachable this
        way, that COULD leave an orphan, so these two asserts cannot fail today.
        They earn their place the day someone converts this to a PROCEDURE with an
        internal COMMIT, which genuinely could orphan a workspace row.

        The real mutant is on `pytest.raises` itself: wrapping the membership
        INSERT in an `EXCEPTION WHEN foreign_key_violation THEN ...` block that
        swallows the error turns this red (`Failed: DID NOT RAISE`) without
        touching either assert below. Mutation-tested against the live function
        and reverted via `alembic downgrade`/`upgrade` rather than left in this
        file — see the PR for the output.
        """
        ghost = str(uuid.uuid4())
        external_id = f"ghost-{uuid.uuid4()}"

        with store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
            with pytest.raises(psycopg.errors.ForeignKeyViolation):
                conn.execute(
                    "SELECT create_workspace_with_founder(%s, %s, %s)",
                    ("Ghost WS", external_id, ghost),
                )

        assert _admin_fetch("SELECT * FROM workspace WHERE external_id = %s", (external_id,)) == []
        assert _admin_fetch("SELECT * FROM membership WHERE principal_id = %s", (ghost,)) == []

    def test_a_workspace_without_its_founder_membership_makes_its_creator_unresolvable(self):
        """H, the stronger form. `principal`'s RLS is membership-derived (0013): a
        principal with no active membership in the current workspace is invisible
        there, not merely unauthorized. Simulated directly (not through the
        function, which cannot produce this state) to show why H matters: a
        workspace whose founder membership failed to land is not a workspace with
        one thing missing, it is a workspace nobody can resolve a principal in.
        """
        orphan_principal = _principal()
        # A workspace with no membership at all — admin-created, bypassing the
        # function on purpose, to reach a state the function itself refuses to
        # produce.
        ws = str(uuid.uuid4())
        _admin(
            "INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)",
            (ws, "No Founder", f"no-founder-{ws[:8]}"),
        )
        try:
            with store.pg(ws) as conn:
                visible = conn.execute(
                    "SELECT id FROM principal WHERE id = %s", (orphan_principal,)
                ).fetchall()
            assert visible == []
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[orphan_principal])

    def test_hardcoded_founder_clearance_matches_the_role_mapping(self):
        """The clearance point. Read back from a real membership row, not from the
        migration's source text — the same idiom as
        `test_audit.py::test_the_sql_check_and_the_python_frozensets_agree`.
        """
        founder = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Clearance Agreement", None, founder)
            row = _admin_fetch(
                "SELECT clearance FROM membership WHERE workspace_id = %s AND principal_id = %s",
                (ws, founder),
            )[0]
            assert row["clearance"] == identity.ROLE_TO_CLEARANCE["founder"]
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])


class TestGrantAndRevoke:
    def test_founder_granting_a_lower_or_equal_role_is_allowed(self):
        """E."""
        founder = _principal()
        newcomer = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Grant Lower", None, founder)

            granted = workspaces.grant_membership(
                newcomer, "advisor",
                workspace_id=ws, actor_principal_id=founder,
            )
            assert granted.role == "advisor"
            assert granted.clearance == identity.ROLE_TO_CLEARANCE["advisor"]
            assert granted.active is True

            equal = workspaces.grant_membership(
                newcomer, "founder",
                workspace_id=ws, actor_principal_id=founder,
            )
            assert equal.role == "founder"
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, newcomer])

    def test_founder_attempting_a_higher_clearance_role_is_denied(self):
        """F. A clearance-3 actor cannot grant `founder` (clearance 4).

        `founder`, not `director`, creates the workspace. `create_workspace()`
        always grants clearance 4 to whoever calls it, regardless of their global
        `principal.role`/`principal.clearance` — so a `director` fixture that
        CREATED the workspace would actually hold clearance 4 there (as its
        founder), and this test would assert nothing. The clearance-3 actor has to
        be GRANTED `director` inside a workspace someone else founded, the same way
        a real one would come to exist.
        """
        founder = _principal()
        director = _principal()
        newcomer = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Grant Higher", None, founder)
            workspaces.grant_membership(
                director, "director", workspace_id=ws, actor_principal_id=founder,
            )

            with pytest.raises(workspaces.EscalationDeniedError):
                workspaces.grant_membership(
                    newcomer, "founder",
                    workspace_id=ws, actor_principal_id=director,
                )

            # Refused before any write: no membership row exists for the target.
            rows = _admin_fetch(
                "SELECT 1 FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (newcomer, ws),
            )
            assert rows == []

            # 6A: a refusal must leave no COMMITTED audit trail either. Read from a
            # fresh admin connection after `grant_membership` has already returned
            # (raised, in this case) — `_admin_fetch` opens its own connection per
            # call, so this can only see what actually committed, never a row still
            # sitting inside the transaction `grant_membership` just rolled back.
            events = _admin_fetch(
                "SELECT 1 FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s",
                (ws, newcomer),
            )
            assert events == []
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, director, newcomer])

    def test_a_lower_member_cannot_demote_a_higher_one_through_grant(self):
        """#249 finding 1: the upsert path must cover the target's CURRENT role.

        An observer may grant `observer` (it does not exceed their own clearance), but
        aimed at the founder that grant is a demotion — refused, founder unchanged.
        """
        founder = _principal()
        observer = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Grant Demote", None, founder)
            workspaces.grant_membership(
                observer, "observer", workspace_id=ws, actor_principal_id=founder,
            )

            with pytest.raises(workspaces.EscalationDeniedError):
                workspaces.grant_membership(
                    founder, "observer", workspace_id=ws, actor_principal_id=observer,
                )

            row = _admin_fetch(
                "SELECT role FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert row["role"] == "founder"
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, observer])

    def test_a_cross_workspace_grant_is_denied(self):
        """G.

        `grant_membership(workspace_id=...)` takes the target workspace as a plain
        argument — the API route enforces "always the caller's own `CurrentWorkspace`,
        never a client-supplied value" by construction (`MembershipGrant` has no
        `workspace_id` field at all). This test calls the domain function directly,
        as if that structural guarantee were bypassed, to check there is a SECOND,
        independent refusal underneath it.

        There is, but not the one an RLS-first intuition predicts, and not (as an
        earlier version of both this function and this test assumed) a side effect
        of the audit write. `store.pg(ws_b)` scopes the session to `ws_b`, and the
        target row's own `workspace_id` is also `ws_b` — so `membership`'s WITH
        CHECK sees no mismatch and the INSERT would succeed on its own (proven by
        `test_the_app_connection_cannot_insert_a_membership_outside_the_selected_
        workspace`, which puts the mismatch on the SQL statement itself rather than
        on the calling principal).

        What actually refuses this call is `grant_membership` resolving the actor
        FIRST, on the connection already scoped to `ws_b`:
        `identity.resolve_principal_by_id(conn, founder_a, workspace_id=ws_b)`
        raises `PrincipalNotFound` because `founder_a` holds no active membership in
        `ws_b` — before any write is attempted. This is on the authorization path,
        not the logging path: it holds even if the audit write were removed,
        batched, or moved after commit, which the earlier `ActorNotInWorkspace`-via-
        audit version did not.
        """
        founder_a = _principal()
        target = _principal()
        # Captured, not inlined: an earlier version passed `_principal()` directly
        # as this argument, which creates the row but discards the only reference
        # to its id — `_cleanup()` below could never be given it, so every run of
        # this test leaked one `principal` row into the shared database. Found by
        # bisecting an unrelated row-count anomaly across a full-file test run,
        # not by inspection — it had been leaking silently before this fix.
        founder_b = _principal()
        ws_a = ws_b = None
        try:
            ws_a = workspaces.create_workspace("Cross A", None, founder_a)
            ws_b = workspaces.create_workspace("Cross B", None, founder_b)

            with pytest.raises(identity.PrincipalNotFound):
                workspaces.grant_membership(
                    target, "observer",
                    workspace_id=ws_b, actor_principal_id=founder_a,
                )

            survivors = _admin_fetch(
                "SELECT 1 FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (target, ws_b),
            )
            assert survivors == []

            # 6A: same invariant as F — refused means no committed audit event
            # either, checked from a fresh admin connection after the raise.
            events = _admin_fetch(
                "SELECT 1 FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s",
                (ws_b, target),
            )
            assert events == []
        finally:
            _cleanup(workspace_ids=[ws_a, ws_b], principal_ids=[founder_a, founder_b, target])

    def test_revoking_sets_active_false_not_a_delete(self):
        founder = _principal()
        member = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Revoke", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )

            revoked = workspaces.revoke_membership(
                member, workspace_id=ws, actor_principal_id=founder,
            )
            assert revoked.active is False
            assert revoked.role == "advisor"

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (member, ws),
            )[0]
            assert row["active"] is False
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])

    # -----------------------------------------------------------------------
    # The last-member guard (#185, the maintainer's ruling — option 2: refuse
    # revoking the LAST ACTIVE membership, not refuse self-revocation). Five
    # tests, numbered to match the ruling's own list.
    # -----------------------------------------------------------------------

    def test_1_revoking_a_member_when_others_remain_active_succeeds(self):
        """1. The ordinary case — `test_revoking_sets_active_false_not_a_delete`
        above already exercises this shape; this one names it explicitly as the
        first of the ruling's five, so the boundary tests read as a set.
        """
        founder = _principal()
        member = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Others Remain", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )

            revoked = workspaces.revoke_membership(
                member, workspace_id=ws, actor_principal_id=founder,
            )
            assert revoked.active is False

            founder_row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert founder_row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])

    def test_2_revoking_the_last_active_member_is_refused(self):
        """2. A single-member workspace: the founder is necessarily the only
        possible actor (`revoke_membership` resolves the actor through an ACTIVE
        membership, and there is only one), so this is inherently a
        self-revocation attempt — and it is refused, not because it is
        self-revocation, but because it would leave zero active members.
        """
        founder = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Last Member", None, founder)

            with pytest.raises(workspaces.LastActiveMembershipError):
                workspaces.revoke_membership(
                    founder, workspace_id=ws, actor_principal_id=founder,
                )

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])

    def test_3_self_revocation_by_a_non_last_member_succeeds(self):
        """3. The assertion the ruling turns on. Option 1 (refuse self-revocation
        outright) would deny this; option 2 (refuse only the LAST active member)
        allows it, because the founder remains after `member` leaves. If this
        test is red, the guard was built as option 1 and needs to be re-read
        against the ruling, not adjusted to pass.
        """
        founder = _principal()
        member = _principal(role="advisor")
        ws = None
        try:
            ws = workspaces.create_workspace("Self Revoke Non Last", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )

            revoked = workspaces.revoke_membership(
                member, workspace_id=ws, actor_principal_id=member,
            )
            assert revoked.active is False

            founder_row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert founder_row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])

    def test_two_workspaces_cannot_share_an_external_id(self):
        founder = _principal()
        external_id = f"org-{uuid.uuid4()}"
        ws = workspaces.create_workspace("First", external_id, founder)
        try:
            with pytest.raises(workspaces.ExternalIdInUseError):
                workspaces.create_workspace("Second", external_id, founder)
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])

    def test_the_guard_and_the_audit_reorder_are_one_change_not_two(self):
        """The two fixes in this same commit are COUPLED, not independent, and
        this test is what pins that rather than leaving it as a claim in a
        docstring. On merged master (#186, before this PR), `revoke_membership`
        wrote its audit event AFTER the `UPDATE` — which made self-revocation of
        ANY member, last or not, raise `audit.ActorNotInWorkspace` (the actor's
        own row was already deactivated by the time the actor-active check ran).
        That was a bug, but it had a side effect nobody designed: a lone founder
        self-revoking got a 422 and stayed active, because the audit-ordering bug
        fired before the workspace could ever reach zero members. #185's guard
        did not exist yet, but master could not be stranded — by accident.

        Reordering the audit write to fix self-revocation (this PR) REMOVES that
        accidental protection. Without the last-member guard landing in the SAME
        change, a lone founder's self-revocation would newly SUCCEED. Shipping
        the audit fix and the guard as two separate PRs would create a real
        window — a commit on master where self-revocation works and nothing
        stops the last member from using it — which must never be a real state
        of this repository, even briefly.

        This test does not (and structurally cannot, by testing the shipped
        code rather than a hypothetical intermediate state) reproduce that
        dangerous window — it pins the CURRENT, combined behaviour precisely
        enough that a future edit which reintroduces the old audit ordering, or
        weakens the guard, is caught by name: a lone founder's self-revocation
        must be refused by `LastActiveMembershipError` specifically, never by
        `ActorNotInWorkspace` — the latter would mean the guard stopped being
        what does the work, silently, because the call would still fail either
        way and a coarser `pytest.raises(Exception)` would not tell them apart.

        Empirically, the two fixes are not symmetric here: reverting ONLY the
        audit reorder (keeping the guard) does not turn THIS test red — the
        guard's `EXISTS` clause still blocks the `UPDATE` before the actor's own
        row is touched, so the audit-ordering bug is invisible in the
        last-member case specifically; the transaction rolls back either way.
        It is `test_3_self_revocation_by_a_non_last_member_succeeds` that
        catches an audit-ordering regression — verified by reverting the
        reorder locally and observing which test actually failed, rather than
        assumed. Both tests are required; neither alone pins the full coupling.
        """
        founder = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Coupling Pin", None, founder)

            try:
                workspaces.revoke_membership(
                    founder, workspace_id=ws, actor_principal_id=founder,
                )
                pytest.fail("lone founder self-revocation must be refused, not succeed")
            except workspaces.LastActiveMembershipError:
                pass
            except audit.ActorNotInWorkspace:
                pytest.fail(
                    "refused for the wrong reason: the guard is not what stopped this — "
                    "the audit-ordering bug is back, and it is only accidentally safe"
                )

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder])

    def test_4_inactive_others_do_not_count_toward_others_exist(self):
        """4. Two membership ROWS exist in this workspace by the time of the
        final call, but only one is ACTIVE — the guard must see the workspace as
        having a single (last) active member, not two, or a revoked row's mere
        presence would wrongly let the real last member be removed too.
        """
        founder = _principal()
        already_gone = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Inactive Others", None, founder)
            workspaces.grant_membership(
                already_gone, "observer", workspace_id=ws, actor_principal_id=founder,
            )
            workspaces.revoke_membership(
                already_gone, workspace_id=ws, actor_principal_id=founder,
            )

            with pytest.raises(workspaces.LastActiveMembershipError):
                workspaces.revoke_membership(
                    founder, workspace_id=ws, actor_principal_id=founder,
                )

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (founder, ws),
            )[0]
            assert row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, already_gone])

    def test_5_the_audit_event_is_written_on_success_not_on_refusal(self):
        """5. A refusal must not leave a trail claiming a revocation happened —
        the same discipline `audit.record_audit_event` and its callers apply
        everywhere else in this codebase, checked here for the new guard
        specifically.
        """
        founder = _principal()
        member = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Audited Refusal", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )
            workspaces.revoke_membership(
                member, workspace_id=ws, actor_principal_id=founder,
            )
            member_events_before = _admin_fetch(
                "SELECT action FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s"
                " ORDER BY created_at",
                (ws, member),
            )
            assert [e["action"] for e in member_events_before] == ["created", "status_changed"]

            with pytest.raises(workspaces.LastActiveMembershipError):
                workspaces.revoke_membership(
                    founder, workspace_id=ws, actor_principal_id=founder,
                )

            founder_events = _admin_fetch(
                "SELECT action FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s",
                (ws, founder),
            )
            # Only the bootstrap `created` event — the refused revoke wrote nothing.
            assert [e["action"] for e in founder_events] == ["created"]
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])

    def test_revoking_a_higher_clearance_member_is_denied(self):
        """Symmetric extension of F for revoke — see the module docstring in
        workspaces.py for why this exists though the ruling only stated the grant
        half.

        The target's membership is seeded through the admin connection with
        `role='director'` (clearance 3 via the mapping) but a STORED `clearance` of
        1 — a deliberately disagreeing row, the same shape #182 documents in
        fifteen other fixtures, and confirmed legal at the schema level: `role` and
        `clearance` are constrained independently (`membership_role_check` on the
        vocabulary, `membership_clearance_fkey` on the 0-4 ladder), and nothing
        ties the two columns to each other. `grant_membership()` cannot produce
        this state itself — it always writes `role` and `clearance` together from
        the same mapping — so a target created through it could never demonstrate
        the bug an earlier version of `revoke_membership` had (comparing against
        the stored column instead of the role-derived value). Seeded directly
        through `_admin`, bypassing `_principal()`'s own now-consistent default,
        specifically to construct the disagreement that bug depended on.
        """
        founder = _principal()
        advisor = _principal(role="advisor")
        director = _principal(role="director")
        ws = None
        try:
            ws = workspaces.create_workspace("Revoke Higher", None, founder)
            workspaces.grant_membership(
                advisor, "advisor", workspace_id=ws, actor_principal_id=founder,
            )
            _admin(
                "INSERT INTO membership (principal_id, workspace_id, role, clearance, active)"
                " VALUES (%s, %s, 'director', 1, true)",
                (director, ws),
            )

            # An advisor (clearance 2) revoking a stored-clearance-1 "director": the
            # column alone would allow it, the role (clearance 3) must not.
            with pytest.raises(workspaces.EscalationDeniedError):
                workspaces.revoke_membership(
                    director, workspace_id=ws, actor_principal_id=advisor,
                )

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (director, ws),
            )[0]
            assert row["active"] is True

            # 6A, third site. The issue names "two existing tests" needing this
            # addition (F and G, both on the grant side); this revoke-side
            # escalation refusal is structurally identical — the clearance check
            # raises before `revoke_membership` ever reaches `record_audit_event`
            # — so the same invariant applies here too. Adding it rather than
            # silently matching the stated count of two.
            events = _admin_fetch(
                "SELECT 1 FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s",
                (ws, director),
            )
            assert events == []
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, advisor, director])

    def test_an_unrecognised_role_is_refused_before_any_write(self):
        founder = _principal()
        target = _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Bad Role", None, founder)
            with pytest.raises(workspaces.UnknownRoleError):
                workspaces.grant_membership(
                    target, "superuser",
                    workspace_id=ws, actor_principal_id=founder,
                )
            rows = _admin_fetch(
                "SELECT 1 FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (target, ws),
            )
            assert rows == []
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, target])

    def test_every_mutation_is_audited(self):
        """Grant, change and revoke each leave a `membership` audit event naming the
        actor. The bootstrap grant itself is checked separately —
        `TestBootstrap.test_the_bootstrap_itself_is_audited` — because it is not
        one of THIS member's events; it is the founder's own, written by
        `create_workspace()` before this member exists.
        """
        founder = _principal()
        member = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Audited", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )
            workspaces.grant_membership(
                member, "director", workspace_id=ws, actor_principal_id=founder,
            )
            workspaces.revoke_membership(
                member, workspace_id=ws, actor_principal_id=founder,
            )

            events = _admin_fetch(
                "SELECT action, actor_principal_id FROM audit_event"
                " WHERE workspace_id = %s AND aggregate_type = 'membership' AND aggregate_id = %s"
                " ORDER BY created_at",
                (ws, member),
            )
            assert [e["action"] for e in events] == ["created", "updated", "status_changed"]
            assert all(str(e["actor_principal_id"]) == founder for e in events)
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])

    def test_a_cross_workspace_revoke_is_denied(self):
        """Domain-level symmetric extension of G for revoke. Every existing
        `revoke_membership` call in this suite is same-workspace; nothing before
        this pinned that the actor-resolution guard also covers revoke's cross-
        workspace shape, only grant's.

        Same mechanism as G: `identity.resolve_principal_by_id(conn, actor_id,
        workspace_id=ws_b)` raises `PrincipalNotFound` because `founder_a` holds
        no active membership in `ws_b`, before `revoke_membership` ever reads a
        `membership` row to revoke.
        """
        founder_a = _principal()
        member_b = _principal()
        ws_a = ws_b = None
        try:
            ws_a = workspaces.create_workspace("Cross Revoke A", None, founder_a)
            founder_b = _principal()
            ws_b = workspaces.create_workspace("Cross Revoke B", None, founder_b)
            workspaces.grant_membership(
                member_b, "advisor", workspace_id=ws_b, actor_principal_id=founder_b,
            )

            with pytest.raises(identity.PrincipalNotFound):
                workspaces.revoke_membership(
                    member_b, workspace_id=ws_b, actor_principal_id=founder_a,
                )

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (member_b, ws_b),
            )[0]
            assert row["active"] is True
        finally:
            _cleanup(workspace_ids=[ws_a, ws_b], principal_ids=[founder_a, founder_b, member_b])

    # -------------------------------------------------------------------
    # 6B — audit failure => rollback, proved by causing a genuine Postgres
    # rejection inside record_audit_event's own INSERT, not a monkeypatch
    # that raises before any SQL runs.
    # -------------------------------------------------------------------

    def test_6b_grant_rolls_back_when_the_audit_insert_genuinely_fails(self):
        """GRANT is the meaningful half of 6B. `record_audit_event` runs AFTER
        the membership INSERT inside `grant_membership`, so proving rollback
        here proves an ALREADY-APPLIED write gets undone — not merely that a
        later statement is skipped, which is all the revoke test below can show.

        `grant_membership` always sends a hardcoded action ('created' or
        'updated') — nothing a caller passes in reaches it — so there is no way
        to make ITS OWN call feed Postgres a bad value. The only way to make
        that INSERT genuinely fail at the database is to narrow what the
        database itself will accept: drop `audit_event_action_check` and
        replace it with one that rejects every real action, for the width of
        this test only, restoring the exact captured definition immediately
        after — not a reconstructed guess, so a drift in `audit.ACTIONS` can
        never leave the restore silently wrong.
        """
        founder = _principal()
        newcomer = _principal()
        ws = None
        narrowed = False
        original_check = None
        try:
            ws = workspaces.create_workspace("Audit Insert Fails Grant", None, founder)

            original_check = _admin_fetch(
                "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint"
                " WHERE conrelid = 'audit_event'::regclass"
                "   AND conname = 'audit_event_action_check'"
            )[0]["def"]
            _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
            # Setting the flag immediately after the DROP, not after the ADD below
            # — a real failure caught here (see this test's own history: the ADD
            # below raised CheckViolation against the table's 15 EXISTING rows the
            # first time this ran, `NOT VALID` not yet present) must still trigger
            # the finally block's restore. Gating the flag on the ADD's success
            # left the DROP committed and unrestored when the ADD itself failed.
            narrowed = True
            _admin(
                "ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check"
                " CHECK (action = 'no_real_caller_ever_sends_this__test_6b') NOT VALID"
            )

            with pytest.raises(psycopg.errors.CheckViolation):
                workspaces.grant_membership(
                    newcomer, "advisor", workspace_id=ws, actor_principal_id=founder,
                )

            # Restore immediately — the narrower a shared table's CHECK stays
            # visible to every other connection, the better, and every
            # assertion below uses a fresh connection of its own anyway.
            _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
            _admin(f"ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check {original_check}")
            narrowed = False

            # The point of this test: the membership INSERT ran and would have
            # committed on its own. Proving it did NOT survive is what "rollback"
            # means here, not merely that an exception was raised.
            rows = _admin_fetch(
                "SELECT 1 FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (newcomer, ws),
            )
            assert rows == [], "the membership INSERT must roll back with the failed audit write"

            events = _admin_fetch(
                "SELECT 1 FROM audit_event WHERE workspace_id = %s AND aggregate_id = %s",
                (ws, newcomer),
            )
            assert events == []
        finally:
            if narrowed and original_check is not None:
                # Only reached if the immediate restore above never ran (an
                # unexpected failure between narrowing and restoring) — defence
                # in depth so a broken test never leaves the SHARED database's
                # CHECK constraint narrowed for every other connection.
                _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
                _admin(f"ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check {original_check}")
            _cleanup(workspace_ids=[ws], principal_ids=[founder, newcomer])

    def test_6b_revoke_audit_insert_failure_is_the_weaker_case_by_construction(self):
        """REVOKE is the weaker half of 6B, and deliberately not described as
        equivalent to the grant test above. `revoke_membership` writes its audit
        event BEFORE the `UPDATE` — reversed from every other mutation in this
        module, and required by #185's self-revocation fix (see
        `revoke_membership`'s own docstring). So when the audit INSERT fails
        here, the `UPDATE` is never even attempted: this proves the membership
        row survives an audit failure that never reached it, not that an
        already-applied write gets undone. Both statements still share one
        transaction, and that is a real guarantee — but it is evidence of a
        different, weaker property than the grant case, and claiming otherwise
        would overstate what this test shows.
        """
        founder = _principal()
        member = _principal(role="observer")
        ws = None
        narrowed = False
        original_check = None
        try:
            ws = workspaces.create_workspace("Audit Insert Fails Revoke", None, founder)
            workspaces.grant_membership(
                member, "advisor", workspace_id=ws, actor_principal_id=founder,
            )

            original_check = _admin_fetch(
                "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint"
                " WHERE conrelid = 'audit_event'::regclass"
                "   AND conname = 'audit_event_action_check'"
            )[0]["def"]
            _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
            narrowed = True  # see the grant test above for why this is set here, not after the ADD
            _admin(
                "ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check"
                " CHECK (action = 'no_real_caller_ever_sends_this__test_6b') NOT VALID"
            )

            with pytest.raises(psycopg.errors.CheckViolation):
                workspaces.revoke_membership(
                    member, workspace_id=ws, actor_principal_id=founder,
                )

            _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
            _admin(f"ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check {original_check}")
            narrowed = False

            row = _admin_fetch(
                "SELECT active FROM membership WHERE principal_id = %s AND workspace_id = %s",
                (member, ws),
            )[0]
            assert row["active"] is True, "the UPDATE must never have been attempted"

            events = _admin_fetch(
                "SELECT action FROM audit_event WHERE workspace_id = %s AND aggregate_id = %s",
                (ws, member),
            )
            # Only the earlier successful grant's 'created' event — no
            # 'status_changed' from this failed revoke attempt.
            assert [e["action"] for e in events] == ["created"]
        finally:
            if narrowed and original_check is not None:
                _admin("ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check")
                _admin(f"ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check {original_check}")
            _cleanup(workspace_ids=[ws], principal_ids=[founder, member])


class TestClearanceFloor:
    """#232 (d): no change may leave a workspace without an active clearance-4 member.

    The #185 guard counts memberships; a demotion leaves every row active, so it could not
    see this. Once nobody holds clearance 4, nobody can grant `founder` or `admin` again.
    """

    def _role(self, principal_id, ws):
        return _admin_fetch(
            "SELECT role, active FROM membership WHERE principal_id = %s AND workspace_id = %s",
            (principal_id, ws),
        )[0]

    def test_a_grant_cannot_demote_the_last_founder_or_admin(self):
        """An admin may demote the founder (4 > 4 is false under (a)), but not then
        themselves: that would leave nobody at clearance 4."""
        founder = _principal()
        admin = _principal(role="admin")
        ws = None
        try:
            ws = workspaces.create_workspace("Floor Grant", None, founder)
            workspaces.grant_membership(admin, "admin", workspace_id=ws, actor_principal_id=founder)
            workspaces.grant_membership(founder, "observer", workspace_id=ws, actor_principal_id=admin)

            with pytest.raises(workspaces.ClearanceFloorError):
                workspaces.grant_membership(admin, "observer", workspace_id=ws, actor_principal_id=admin)
            assert self._role(admin, ws)["role"] == "admin"
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, admin])

    def test_a_revoke_cannot_remove_the_last_founder_while_others_remain(self):
        """The case #185 could not see: an observer keeps its `EXISTS` true, so the sole
        founder's self-revocation used to succeed and strand the workspace at clearance 0."""
        founder = _principal()
        observer = _principal(role="observer")
        ws = None
        try:
            ws = workspaces.create_workspace("Floor Revoke", None, founder)
            workspaces.grant_membership(observer, "observer", workspace_id=ws, actor_principal_id=founder)

            with pytest.raises(workspaces.ClearanceFloorError):
                workspaces.revoke_membership(founder, workspace_id=ws, actor_principal_id=founder)
            assert self._role(founder, ws) == {"role": "founder", "active": True}
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[founder, observer])

    def test_a_second_founder_may_still_leave(self):
        """The floor targets the harm, not the actor: with another founder present,
        demoting or revoking one of them is ordinary."""
        f1, f2 = _principal(), _principal()
        ws = None
        try:
            ws = workspaces.create_workspace("Floor Ordinary", None, f1)
            workspaces.grant_membership(f2, "founder", workspace_id=ws, actor_principal_id=f1)
            revoked = workspaces.revoke_membership(f2, workspace_id=ws, actor_principal_id=f2)
            assert revoked.active is False
        finally:
            _cleanup(workspace_ids=[ws], principal_ids=[f1, f2])

    def test_two_concurrent_demotions_cannot_both_strand_the_workspace(self):
        """Two founders demote each other at once, ten times. A count-then-write floor
        would let both through; the ordered lock in `_lock_active_memberships` must let
        exactly one succeed, and the workspace must always keep a founder."""
        import threading

        for attempt in range(10):
            f1, f2 = _principal(), _principal()
            ws = None
            try:
                ws = workspaces.create_workspace(f"Floor Race {attempt}", None, f1)
                workspaces.grant_membership(f2, "founder", workspace_id=ws, actor_principal_id=f1)
                barrier = threading.Barrier(2)
                outcomes: list = []

                def demote(actor, target):
                    barrier.wait()
                    try:
                        workspaces.grant_membership(target, "observer", workspace_id=ws, actor_principal_id=actor)
                        outcomes.append("ok")
                    except (workspaces.ClearanceFloorError, workspaces.EscalationDeniedError) as exc:
                        outcomes.append(type(exc).__name__)

                threads = [
                    threading.Thread(target=demote, args=(f1, f2)),
                    threading.Thread(target=demote, args=(f2, f1)),
                ]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()

                assert sorted(outcomes).count("ok") == 1, (attempt, outcomes)
                founders = _admin_fetch(
                    "SELECT 1 FROM membership WHERE workspace_id = %s AND active"
                    " AND role IN ('founder', 'admin')",
                    (ws,),
                )
                assert len(founders) == 1, (attempt, outcomes)
            finally:
                _cleanup(workspace_ids=[ws], principal_ids=[f1, f2])
