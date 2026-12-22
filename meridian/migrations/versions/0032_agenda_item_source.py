"""Link an agenda item to the commitment or decision it was raised from (#110).

Without the link, "is this already on the agenda?" could only be answered by comparing
titles: renaming an item brought its suggestion back, and two commitments with one title
hid each other.

Two nullable columns rather than `source_kind` / `source_id`, so each is a real foreign
key. Both are composite on `workspace_id` like every tenant key since `0019`, so an item
cannot point at another workspace's record even if the domain check is bypassed.

`ON DELETE SET NULL (column)` names the column on purpose. The bare form also nulls
`workspace_id`, which is NOT NULL, so deleting the source would fail (the bug `0021`
fixed for `decision`).

Existing items keep no source. Guessing one from the title is the fault being removed.

Revision ID: 0032_agenda_item_source
Revises: 0031_membership_request
Create Date: 2026-12-22
"""
from alembic import op

revision = "0032_agenda_item_source"
down_revision = "0031_membership_request"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE agenda_item
            ADD COLUMN source_commitment_id UUID,
            ADD COLUMN source_decision_id UUID,
            ADD CONSTRAINT agenda_item_source_commitment_workspace_fk
                FOREIGN KEY (source_commitment_id, workspace_id)
                REFERENCES commitment(id, workspace_id)
                ON DELETE SET NULL (source_commitment_id),
            ADD CONSTRAINT agenda_item_source_decision_workspace_fk
                FOREIGN KEY (source_decision_id, workspace_id)
                REFERENCES decision(id, workspace_id)
                ON DELETE SET NULL (source_decision_id),
            ADD CONSTRAINT agenda_item_one_source
                CHECK (source_commitment_id IS NULL OR source_decision_id IS NULL)
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER TABLE agenda_item
            DROP CONSTRAINT agenda_item_one_source,
            DROP CONSTRAINT agenda_item_source_decision_workspace_fk,
            DROP CONSTRAINT agenda_item_source_commitment_workspace_fk,
            DROP COLUMN source_decision_id,
            DROP COLUMN source_commitment_id
        """
    )
