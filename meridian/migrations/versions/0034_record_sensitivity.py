"""decision, commitment and decision_stance carry a sensitivity (P6-A)

DECISION RECORD: Devguru, 2026-12-23. What is approved from confidential meeting notes must
follow the access rules of those notes. Until now none of these tables had a level, so text
approved from level-3 notes was readable by every member of the workspace.

Each row carries its own level, because one decision can hold a commitment or a position
taken from more sensitive notes than the decision itself. A resolution has no text that did
not come from someone reading its decision, so it follows `decision.sensitivity` and needs
no column. An agenda item follows the decision or commitment it was raised from.

DEFAULT 0 is the level every existing row already has in practice: anyone in the workspace
reads it. A record typed in by hand still starts there. Readers default to clearance 0, so a
caller that forgets to say who is asking sees less, not more.

Revision ID: 0034_record_sensitivity
Revises: 0033_meeting_notes
Create Date: 2026-12-23
"""
from alembic import op

revision = "0034_record_sensitivity"
down_revision = "0033_meeting_notes"
branch_labels = None
depends_on = None

_TABLES = ("decision", "commitment", "decision_stance")


def upgrade() -> None:
    for table in _TABLES:
        op.execute(
            f"ALTER TABLE {table} ADD COLUMN sensitivity INT NOT NULL DEFAULT 0 "
            "REFERENCES sensitivity(level)"
        )


def downgrade() -> None:
    # Dropping the column would publish every restricted record to the whole workspace.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM decision WHERE sensitivity > 0)
               OR EXISTS (SELECT 1 FROM commitment WHERE sensitivity > 0)
               OR EXISTS (SELECT 1 FROM decision_stance WHERE sensitivity > 0) THEN
                RAISE EXCEPTION 'restricted records exist; downgrading would show them to everyone';
            END IF;
        END $$;
        """
    )
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} DROP COLUMN sensitivity")
