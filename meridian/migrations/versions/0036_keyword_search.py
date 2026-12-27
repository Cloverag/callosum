"""chunk.search and chunk.context: find a passage by its words, and by where it stands

`search` holds the words of a passage, ready for Postgres full-text search. `context` is one line
that places the passage: its document's title and kind, and the heading above it. The line is
searched and embedded with the passage but is never part of `chunk.text`, which must stay equal to
`raw_text[start_char:end_char]`.

A trigger fills `search` whenever a passage is written, so no insert has to. Everything that is not a
letter or a digit becomes a space first: the parser reads the "-2041" of "MSA-2041" as a negative
number, and "MSA 2041" would not find it. `retrieve._FOUND` treats the question the same way.

An accent stored apart from its letter is joined to it first, or "Müller" would become two words. Only
the first 150,000 letters of a passage are indexed: Postgres refuses a tsvector over 1 MB, and one old
unsplit passage could not be stored again. A passage is normally 3,000 letters.

There is deliberately NO GIN index on `search`. The app role is under row-level security, and
Postgres will not use an index for `@@` there: the operator is not marked leakproof, so it must run
after the tenant policy. An index would cost every write and serve no reader.

Nobody has to stop working. Both columns start empty, so adding them changes no stored row. (A
generated column would rewrite the table and its vector index with everyone locked out: 18 seconds for
15,000 passages on a laptop, and longer with every document.) `callosum reembed` then fills the old
passages, one document at a time, while people work. Until it has, those are found by meaning only,
as they were before.

Adding a column still needs the table to itself for a moment, and an answer keeps it in use while the
model writes. Everyone who came later would queue behind that wait, so it gives up after 5 seconds with
nothing changed: run it again.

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
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("ALTER TABLE chunk ADD COLUMN context TEXT, ADD COLUMN search TSVECTOR")
    op.execute(
        """
        CREATE FUNCTION chunk_search_words() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
        BEGIN
            NEW.search := to_tsvector('english', regexp_replace(
                normalize(coalesce(NEW.context, '') || ' ' || left(NEW.text, 150000), NFC), '[^[:alnum:]]+', ' ', 'g'));
            RETURN NEW;
        END $$
        """
    )
    op.execute(
        "CREATE TRIGGER chunk_search_words BEFORE INSERT OR UPDATE ON chunk"
        " FOR EACH ROW EXECUTE FUNCTION chunk_search_words()"
    )


def downgrade() -> None:
    # Both are derived from the document and can be made again.
    op.execute("DROP TRIGGER chunk_search_words ON chunk")
    op.execute("DROP FUNCTION chunk_search_words()")
    op.execute("ALTER TABLE chunk DROP COLUMN search, DROP COLUMN context")
