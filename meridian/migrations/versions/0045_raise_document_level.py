"""A document can be closed further, and never opened again (P8.5, 30)

A level was set once. Whoever filed the salary review as Internal could not close it. Raising it is a
correction like any other, so who did it and why goes into `record_correction`. The database refuses to
lower the level of a document or a passage, whoever asks.

Revision ID: 0045_raise_document_level
Revises: 0044_position_by_person
Create Date: 2027-01-02
"""
from alembic import op

revision = "0045_raise_document_level"
down_revision = "0044_position_by_person"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE record_correction
            ADD COLUMN document_id UUID,
            DROP CONSTRAINT record_correction_one_record,
            ADD CONSTRAINT record_correction_one_record
                CHECK (num_nonnulls(decision_id, commitment_id, attendee_id, document_id) = 1),
            ADD CONSTRAINT record_correction_document_fk
                FOREIGN KEY (document_id, workspace_id)
                REFERENCES document (id, workspace_id) ON DELETE CASCADE
        """
    )
    op.execute(
        "CREATE INDEX ix_record_correction_document_id ON record_correction (document_id)"
        " WHERE document_id IS NOT NULL"
    )
    op.execute(
        """
        CREATE FUNCTION keep_level() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'the level of % % cannot be lowered', TG_TABLE_NAME, OLD.id
                USING ERRCODE = 'restrict_violation';
        END $$
        """
    )
    for table in ("document", "chunk"):
        op.execute(
            f"CREATE TRIGGER keep_level BEFORE UPDATE OF sensitivity ON {table} FOR EACH ROW"
            " WHEN (NEW.sensitivity < OLD.sensitivity) EXECUTE FUNCTION keep_level()"
        )


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): this is the only copy of who closed a document, and why.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM record_correction WHERE document_id IS NOT NULL) THEN
                RAISE EXCEPTION 'levels were raised; downgrading would delete who did it and why';
            END IF;
        END $$;
        """
    )
    for table in ("document", "chunk"):
        op.execute(f"DROP TRIGGER keep_level ON {table}")
    op.execute("DROP FUNCTION keep_level()")
    # The check goes with the column.
    op.execute(
        """
        ALTER TABLE record_correction
            DROP COLUMN document_id,
            ADD CONSTRAINT record_correction_one_record
                CHECK (num_nonnulls(decision_id, commitment_id, attendee_id) = 1)
        """
    )
