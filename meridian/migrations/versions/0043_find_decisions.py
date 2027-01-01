"""The words of a decision are kept beside it, so that searching does not work them out again (P8.5)

A search over decisions made this list for every decision of the company, twice. Postgres now keeps it
up to date itself. No index: Postgres does not use one on it under row-level security (see
`docs/performance.md`), and comparing ready lists is quick.

Revision ID: 0043_find_decisions
Revises: 0042_keep_the_record
Create Date: 2027-01-02
"""
from alembic import op

revision = "0043_find_decisions"
down_revision = "0042_keep_the_record"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE decision ADD COLUMN words tsvector GENERATED ALWAYS AS (
            to_tsvector('english', title || ' ' || coalesce(rationale, '') || ' ' || coalesce(topic, '')
                                   || ' ' || coalesce(requested_approval, ''))
        ) STORED
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE decision DROP COLUMN words")
