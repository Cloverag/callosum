"""Join by invitation (P6.5-B, ADR-021)

A founder or an admin makes an invitation for one email address and sends its link. Using the link is
the only thing, apart from an operator, that creates a person: a login alone still never does.

`invitation` keeps the SHA-256 of the link's secret, never the secret, and the runtime role may not
read even that. It may add a row, list its own workspace's, and close an open one. It cannot choose
how long a link lives (the default decides), write an invitation in nobody's name, or open a closed one.

`invited_by` NULL is an operator's invitation, for the first founder of a company that has nobody yet.

Three functions run as their owner, because all this happens before the caller is in any workspace:

  usable_invitation   the one rule for "this link still works". Not callable by the runtime role.
  look_at_invitation  what the page shows before signing in.
  accept_invitation   the person, their login and their membership, together or not at all. Role,
                      workspace and name come from the invitation. The caller brings the secret and
                      what the login provider said, and nothing else.

Revision ID: 0039_invitations
Revises: 0038_company_and_profile
Create Date: 2027-01-01
"""
from alembic import op

revision = "0039_invitations"
down_revision = "0038_company_and_profile"
branch_labels = None
depends_on = None

_AGGREGATE_TYPES_BEFORE = (
    "('meeting', 'agenda_item', 'document', 'decision', 'board_pack', 'minutes', "
    "'board_member', 'resolution', 'commitment', 'audit', 'membership', "
    "'membership_request', 'meeting_note', 'note_suggestion', 'meeting_attendee', 'company', 'person')"
)
_AGGREGATE_TYPES_AFTER = _AGGREGATE_TYPES_BEFORE[:-1] + ", 'invitation')"

_FUNCTIONS = ("accept_invitation(TEXT, TEXT, TEXT, TEXT)", "look_at_invitation(TEXT)", "usable_invitation(TEXT)")


def _set_aggregate_types(allowed: str) -> None:
    op.execute(
        f"""
        ALTER TABLE audit_event
            DROP CONSTRAINT IF EXISTS audit_event_aggregate_type_check,
            ADD CONSTRAINT audit_event_aggregate_type_check
                CHECK (aggregate_type IN {allowed});
        """
    )


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE invitation (
            id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id  UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            name          TEXT NOT NULL CHECK (btrim(name) <> ''),
            email         TEXT NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '_%@_%'),
            role          TEXT NOT NULL
                CHECK (role IN ('founder', 'admin', 'exec', 'director', 'investor', 'advisor', 'observer')),
            -- Written beside the role, like `membership.clearance`, and not read to decide anything.
            clearance     INT  NOT NULL REFERENCES sensitivity(level),
            secret_hash   BYTEA NOT NULL UNIQUE CHECK (length(secret_hash) = 32),
            invited_by    UUID,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            expires_at    TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
            status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'used', 'withdrawn')),
            closed_at     TIMESTAMPTZ,
            -- Who used it, or who withdrew it. NULL when an operator replaced it.
            closed_by     UUID REFERENCES principal(id),
            CHECK ((status = 'open') = (closed_at IS NULL)),
            -- The inviter is, or was, in this same workspace.
            FOREIGN KEY (invited_by, workspace_id) REFERENCES membership (principal_id, workspace_id)
        )
        """
    )
    # One link that works for each person: a new one replaces the old.
    op.execute("CREATE UNIQUE INDEX invitation_one_open ON invitation (workspace_id, email) WHERE status = 'open'")

    op.execute("ALTER TABLE invitation ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE invitation FORCE ROW LEVEL SECURITY")
    mine = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"
    op.execute(f"CREATE POLICY tenant_isolation ON invitation FOR SELECT USING ({mine})")
    op.execute(
        f"CREATE POLICY tenant_invites ON invitation FOR INSERT WITH CHECK ({mine} AND invited_by IS NOT NULL AND status = 'open')"
    )
    op.execute(
        f"CREATE POLICY tenant_closes ON invitation FOR UPDATE USING ({mine} AND status = 'open') WITH CHECK ({mine})"
    )
    # `0004` grants everything on every new table, so the REVOKE is what makes the list below true.
    op.execute("REVOKE ALL ON invitation FROM callosum_app")
    op.execute(
        "GRANT SELECT (id, workspace_id, name, email, role, invited_by, created_at, expires_at, status, closed_at, closed_by)"
        " ON invitation TO callosum_app"
    )
    op.execute(
        "GRANT INSERT (workspace_id, name, email, role, clearance, secret_hash, invited_by) ON invitation TO callosum_app"
    )
    op.execute("GRANT UPDATE (status, closed_at, closed_by) ON invitation TO callosum_app")

    op.execute(
        """
        CREATE FUNCTION usable_invitation(p_secret TEXT) RETURNS SETOF invitation
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
        AS $$
            SELECT i.* FROM invitation i
             WHERE i.secret_hash = sha256(convert_to(p_secret, 'UTF8'))
               AND i.status = 'open'
               AND i.expires_at > now()
               AND CASE
                     -- An operator's: only while the company has nobody.
                     WHEN i.invited_by IS NULL THEN
                       NOT EXISTS (SELECT 1 FROM membership m WHERE m.workspace_id = i.workspace_id AND m.active)
                     -- Somebody's: only while they may still invite (ADR-019).
                     ELSE EXISTS (SELECT 1 FROM membership m
                                   WHERE m.workspace_id = i.workspace_id AND m.principal_id = i.invited_by
                                     AND m.active AND m.role IN ('founder', 'admin'))
                   END
        $$
        """
    )
    op.execute(
        """
        CREATE FUNCTION look_at_invitation(p_secret TEXT)
        RETURNS TABLE (company TEXT, invited_by TEXT, name TEXT, email TEXT, role TEXT, expires_at TIMESTAMPTZ)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
        AS $$
            SELECT w.name, p.name, i.name, i.email, i.role, i.expires_at
              FROM usable_invitation(p_secret) i
              JOIN workspace w ON w.id = i.workspace_id
         LEFT JOIN principal p ON p.id = i.invited_by
        $$
        """
    )
    op.execute(
        """
        CREATE FUNCTION accept_invitation(
            p_secret TEXT, p_provider TEXT, p_subject TEXT, p_email TEXT,
            OUT o_outcome TEXT, OUT o_principal_id UUID, OUT o_workspace_id UUID, OUT o_invitation_id UUID
        )
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
        AS $$
        DECLARE
            v invitation;
        BEGIN
            SELECT * INTO v FROM usable_invitation(p_secret);
            IF v.id IS NULL THEN o_outcome := 'closed'; RETURN; END IF;
            IF v.email IS DISTINCT FROM lower(btrim(p_email)) THEN o_outcome := 'email'; RETURN; END IF;

            -- Two uses of one link queue here, and so does the removal of whoever sent it. Memberships
            -- are locked before the invitation, as `revoke_membership` does, so they cannot deadlock.
            PERFORM 1 FROM membership m
              WHERE m.principal_id = v.invited_by AND m.workspace_id = v.workspace_id FOR SHARE;
            PERFORM 1 FROM invitation i WHERE i.id = v.id FOR UPDATE;
            PERFORM 1 FROM usable_invitation(p_secret);
            IF NOT FOUND THEN o_outcome := 'closed'; RETURN; END IF;

            SELECT pi.principal_id INTO o_principal_id FROM principal_identity pi
             WHERE pi.provider = p_provider AND pi.subject = p_subject;
            IF o_principal_id IS NULL THEN
                -- Never link a new login to somebody who is already here because the email is the same:
                -- addresses are given to new people, and it would open every company of the first (ADR-010).
                IF EXISTS (SELECT 1 FROM principal p WHERE lower(btrim(p.email)) = v.email) THEN
                    o_outcome := 'known'; RETURN;
                END IF;
                -- `principal.role` and `.clearance` are from before memberships and decide nothing.
                INSERT INTO principal (name, email, role, clearance) VALUES (v.name, v.email, v.role, 0)
                  RETURNING id INTO o_principal_id;
                INSERT INTO principal_identity (principal_id, provider, subject)
                  VALUES (o_principal_id, p_provider, p_subject);
            END IF;

            INSERT INTO membership AS m (principal_id, workspace_id, role, clearance, active)
            VALUES (o_principal_id, v.workspace_id, v.role, v.clearance, true)
            ON CONFLICT (principal_id, workspace_id) DO UPDATE
                SET role = EXCLUDED.role, clearance = EXCLUDED.clearance, active = true
                WHERE NOT m.active;
            -- Somebody who already has access keeps the role they have. The link is spent all the same.
            o_outcome := CASE WHEN FOUND THEN 'joined' ELSE 'member' END;

            UPDATE invitation i SET status = 'used', closed_at = now(), closed_by = o_principal_id WHERE i.id = v.id;
            o_workspace_id := v.workspace_id;
            o_invitation_id := v.id;
        END;
        $$
        """
    )
    for function in _FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {function} FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION accept_invitation(TEXT, TEXT, TEXT, TEXT), look_at_invitation(TEXT) TO callosum_app")
    _set_aggregate_types(_AGGREGATE_TYPES_AFTER)


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): who invited whom is a record.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM invitation)
               OR EXISTS (SELECT 1 FROM audit_event WHERE aggregate_type = 'invitation') THEN
                RAISE EXCEPTION 'somebody has been invited; downgrading would delete the record of it';
            END IF;
        END $$;
        """
    )
    for function in _FUNCTIONS:
        op.execute(f"DROP FUNCTION IF EXISTS {function}")
    op.execute("DROP TABLE IF EXISTS invitation")
    _set_aggregate_types(_AGGREGATE_TYPES_BEFORE)
