"""chunk.search and chunk.context: find a passage by its words, and by where it stands

`search` holds the words of a passage, ready for Postgres full-text search. `context` is one line
that places the passage: its document's title and kind, and the heading above it. The line is
searched and embedded with the passage but is never part of `chunk.text`, which must stay equal to
`raw_text[start_char:end_char]`.

`search` is a generated column, so no insert has to fill it. Everything that is not a letter or a
digit becomes a space first: the parser reads the "-2041" of "MSA-2041" as a negative number, and
"MSA 2041" would not find it. `retrieve._FOUND` treats the question the same way.

There is deliberately NO GIN index on `search`. The app role is under row-level security, and
Postgres will not use an index for `@@` there: the operator is not marked leakproof, so it must run
after the tenant policy. An index would cost every write and serve no reader.

`context` is NULL for passages stored before this migration, until `callosum reembed` fills it.
Adding a stored generated column rewrites the table, so passages are locked while this runs.

Revision ID: 0036_keyword_search
Revises: 0035_record_correction
Create Date: 2026-12-27
"""
from alembic import op

revision = "0036_keyword_search"
down_revision = "0035_record_correction"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE chunk
            ADD COLUMN context TEXT,
            ADD COLUMN search TSVECTOR GENERATED ALWAYS AS (
                to_tsvector('english', regexp_replace(
                    coalesce(context, '') || ' ' || text, '[^[:alnum:]]+', ' ', 'g'))
            ) STORED
        """
    )


def downgrade() -> None:
    # Both are derived from the document and can be made again.
    op.execute("ALTER TABLE chunk DROP COLUMN search, DROP COLUMN context")
