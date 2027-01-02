"""A position belongs to a person, not to a name (P8.5, 31)

`decision_stance` was unique by name. Somebody renamed while a decision was open could be given a second
position on it, and of two people with one name only one could have any. `board_member_id` has been there
since 0012 and was never filled. It is filled here where exactly one person of the board has that name, and
it now decides what is one position. A position of somebody who is not on the board stays unique by name.

Revision ID: 0044_position_by_person
Revises: 0043_find_decisions
Create Date: 2027-01-02
"""
from alembic import op

revision = "0044_position_by_person"
down_revision = "0043_find_decisions"
branch_labels = None
depends_on = None


def _lock(person: str) -> None:
    """The lock of 0042, which compares `person` too: a settled position is not handed to somebody else."""
    fields = f"decision_id, person_name, stance, comment, workspace_id{person}".split(", ")
    new, old = (", ".join(f"{row}.{f}" for f in fields) for row in ("NEW", "OLD"))
    op.execute(
        f"""
        CREATE OR REPLACE FUNCTION keep_settled_stance() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF ({new}) IS NOT DISTINCT FROM ({old}) THEN
                    RETURN NEW;
                END IF;
                IF EXISTS (SELECT 1 FROM decision WHERE id = OLD.decision_id AND status <> 'proposed') THEN
                    RAISE EXCEPTION 'decision % is settled and keeps its positions', OLD.decision_id
                        USING ERRCODE = 'restrict_violation';
                END IF;
            END IF;
            IF EXISTS (SELECT 1 FROM decision WHERE id = NEW.decision_id AND status <> 'proposed') THEN
                RAISE EXCEPTION 'decision % is settled and takes no positions', NEW.decision_id
                    USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$
        """
    )


def upgrade() -> None:
    op.execute(
        """
        UPDATE decision_stance s SET board_member_id = b.id
          FROM (SELECT workspace_id, btrim(full_name) AS name, min(id::text)::uuid AS id
                  FROM board_member GROUP BY 1, 2 HAVING count(*) = 1) b
         WHERE s.board_member_id IS NULL AND b.workspace_id = s.workspace_id AND b.name = btrim(s.person_name)
           -- "Ana" and "Ana " were two names: neither is given to her, and both stay as they were said.
           AND NOT EXISTS (SELECT 1 FROM decision_stance o WHERE o.decision_id = s.decision_id AND o.id <> s.id
                              AND (btrim(o.person_name) = b.name OR o.board_member_id = b.id))
        """
    )
    op.execute("ALTER TABLE decision_stance DROP CONSTRAINT stance_unique_person")
    op.execute(
        "CREATE UNIQUE INDEX stance_once_per_member ON decision_stance (decision_id, board_member_id)"
        " WHERE board_member_id IS NOT NULL"
    )
    op.execute(
        "CREATE UNIQUE INDEX stance_once_per_name ON decision_stance (decision_id, person_name)"
        " WHERE board_member_id IS NULL"
    )
    _lock(", board_member_id")


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): two people of one name cannot both be kept by name alone.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM decision_stance GROUP BY decision_id, person_name HAVING count(*) > 1) THEN
                RAISE EXCEPTION 'two people of one name have a position on one decision; downgrading would lose one';
            END IF;
        END $$
        """
    )
    _lock("")
    op.execute("DROP INDEX stance_once_per_name")
    op.execute("DROP INDEX stance_once_per_member")
    op.execute("ALTER TABLE decision_stance ADD CONSTRAINT stance_unique_person UNIQUE (decision_id, person_name)")
