"""record_correction: who changed a decision or commitment, when, why, and what it said before (P6-C)

FR-LIVE-04 asks that a manual edit keep its author, time and reason. `audit_event` cannot
answer that for a reader: it deliberately leaves free text out, and who may read it is still
undecided (D7). This table holds the old and new words, and is read with the record itself,
so whoever may read the record may read its corrections and nobody else.

One row is one save. `changes` maps each field that moved to its old and new value. The
source of a record is not copied here: `note_suggestion.result_id` already leads back to the
words it came from.

INSERT and SELECT only. A correction is itself never corrected, so `callosum_app` is granted
neither UPDATE nor DELETE.

No DEFAULT on `workspace_id` (#196). Foreign keys are composite, as `0019` requires.

Revision ID: 0035_record_correction
Revises: 0034_record_sensitivity
Create Date: 2026-12-23
"""
from alembic import op

revision = "0035_record_correction"
down_revision = "0034_record_sensitivity"
branch_labels = None
depends_on = None

_PREDICATE = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE record_correction (
            id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id   UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            decision_id    UUID,
            commitment_id  UUID,

            -- {"title": {"from": "...", "to": "..."}}
            changes        JSONB NOT NULL
                               CHECK (jsonb_typeof(changes) = 'object' AND changes <> '{}'::jsonb),
            reason         TEXT NOT NULL CHECK (btrim(reason) <> ''),
            -- Nullable like `audit_event.actor_principal_id`; every route supplies it.
            corrected_by   UUID REFERENCES principal(id),
            corrected_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

            CONSTRAINT record_correction_one_record CHECK (num_nonnulls(decision_id, commitment_id) = 1),
            CONSTRAINT record_correction_decision_fk
                FOREIGN KEY (decision_id, workspace_id)
                REFERENCES decision (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT record_correction_commitment_fk
                FOREIGN KEY (commitment_id, workspace_id)
                REFERENCES commitment (id, workspace_id) ON DELETE CASCADE
        )
        """
    )
    for column in ("decision_id", "commitment_id"):
        op.execute(
            f"CREATE INDEX ix_record_correction_{column} ON record_correction ({column}) "
            f"WHERE {column} IS NOT NULL"
        )
    op.execute("ALTER TABLE record_correction ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE record_correction FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON record_correction FOR ALL "
        f"USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})"
    )
    op.execute("REVOKE UPDATE, DELETE ON record_correction FROM callosum_app")
    op.execute("GRANT SELECT, INSERT ON record_correction TO callosum_app")


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): this is the only copy of what a record said before.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM record_correction) THEN
                RAISE EXCEPTION 'corrections exist; downgrading would delete them';
            END IF;
        END $$;
        """
    )
    op.execute("DROP TABLE record_correction")
