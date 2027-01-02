"""From decision to work (P8): a recorded exception, sends a person confirmed, and who wrote an update

Exit criterion 1 asks that a passed decision has work, or a recorded reason why it needs none.
`decision_no_work` is that reason. It is never deleted: adding work, or a person, lifts it.

`delivery` is the outbox of FR-EXEC-03. A row exists only because a person confirmed it, and holds the
exact words they saw: nothing may change `recipient`, `subject` or `body` afterwards. Its `id` is the
key the other system recognises a repeat by. `unclear` is a send that may or may not have arrived: for
e-mail nobody can know, so it is never repeated without a person.

`commitment_update.written_by` is who was signed in. `author_board_member_id` is whom it is said for.
`workspace.reminder_days` is how long before its due date work counts as due soon (FR-EXEC-04).

Revision ID: 0041_execution
Revises: 0040_decision_record
Create Date: 2027-01-02
"""
from alembic import op

revision = "0041_execution"
down_revision = "0040_decision_record"
branch_labels = None
depends_on = None

_PREDICATE = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE decision_no_work (
            id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id  UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            decision_id   UUID NOT NULL,
            reason        TEXT NOT NULL CHECK (btrim(reason) <> ''),
            said_by       UUID REFERENCES principal(id),
            said_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            lifted_by     UUID REFERENCES principal(id),
            lifted_at     TIMESTAMPTZ,

            CONSTRAINT decision_no_work_decision_fk
                FOREIGN KEY (decision_id, workspace_id) REFERENCES decision (id, workspace_id) ON DELETE CASCADE
        )
        """
    )
    op.execute("CREATE UNIQUE INDEX decision_no_work_once ON decision_no_work (decision_id) WHERE lifted_at IS NULL")
    op.execute(
        """
        CREATE TABLE delivery (
            id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id   UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            commitment_id  UUID NOT NULL,
            kind           TEXT NOT NULL CHECK (kind IN ('reminder', 'task')),
            -- An e-mail address for a reminder, the name of the other system for a task.
            recipient      TEXT NOT NULL CHECK (btrim(recipient) <> ''),
            subject        TEXT NOT NULL CHECK (btrim(subject) <> ''),
            body           TEXT NOT NULL,
            confirmed_by   UUID NOT NULL REFERENCES principal(id),
            confirmed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

            status         TEXT NOT NULL DEFAULT 'waiting'
                               CHECK (status IN ('waiting', 'sending', 'delivered', 'failed', 'unclear', 'cancelled')),
            attempts       INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
            next_try_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            -- Until when the process that took it may still be sending.
            held_until     TIMESTAMPTZ,
            last_error     TEXT,
            external_id    TEXT,
            external_url   TEXT,
            finished_at    TIMESTAMPTZ,

            CONSTRAINT delivery_commitment_fk
                FOREIGN KEY (commitment_id, workspace_id) REFERENCES commitment (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT delivery_held CHECK ((status = 'sending') = (held_until IS NOT NULL)),
            CONSTRAINT delivery_task_has_its_id CHECK (kind <> 'task' OR status <> 'delivered' OR external_id IS NOT NULL)
        )
        """
    )
    op.execute("CREATE INDEX ix_delivery_commitment ON delivery (commitment_id)")
    op.execute("CREATE INDEX ix_delivery_due ON delivery (next_try_at) WHERE status IN ('waiting', 'sending')")
    op.execute(
        "CREATE UNIQUE INDEX delivery_one_task ON delivery (commitment_id)"
        " WHERE kind = 'task' AND status IN ('waiting', 'sending', 'delivered', 'unclear')"
    )
    op.execute(
        "CREATE UNIQUE INDEX delivery_one_reminder_at_a_time ON delivery (commitment_id)"
        " WHERE kind = 'reminder' AND status IN ('waiting', 'sending')"
    )
    for table in ("decision_no_work", "delivery"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} FOR ALL USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})")
        op.execute(f"REVOKE ALL ON {table} FROM callosum_app")
    op.execute("GRANT SELECT, INSERT, UPDATE (lifted_by, lifted_at) ON decision_no_work TO callosum_app")
    op.execute(
        "GRANT SELECT, INSERT (workspace_id, commitment_id, kind, recipient, subject, body, confirmed_by),"
        " UPDATE (status, attempts, next_try_at, held_until, last_error, external_id, external_url, finished_at)"
        " ON delivery TO callosum_app"
    )
    op.execute("ALTER TABLE commitment_update ADD COLUMN written_by UUID REFERENCES principal(id)")
    op.execute(
        "ALTER TABLE workspace ADD COLUMN reminder_days INT NOT NULL DEFAULT 7 CHECK (reminder_days BETWEEN 0 AND 60)"
    )
    op.execute("GRANT UPDATE (reminder_days) ON workspace TO callosum_app")


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): these rows are the only record of what was said and sent.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM decision_no_work) OR EXISTS (SELECT 1 FROM delivery)
               OR EXISTS (SELECT 1 FROM commitment_update WHERE written_by IS NOT NULL)
               OR EXISTS (SELECT 1 FROM workspace WHERE reminder_days <> 7) THEN
                RAISE EXCEPTION 'exceptions, sends, named updates or a changed number of days exist; downgrading would delete them';
            END IF;
        END $$;
        """
    )
    op.execute("REVOKE UPDATE (reminder_days) ON workspace FROM callosum_app")
    op.execute("ALTER TABLE workspace DROP COLUMN reminder_days")
    op.execute("ALTER TABLE commitment_update DROP COLUMN written_by")
    op.execute("DROP TABLE delivery")
    op.execute("DROP TABLE decision_no_work")
