"""Nothing on the record can be deleted by the running application (P8.5)

0040 took DELETE on decisions, positions and minutes from `callosum_app`, but deleting their meeting
still deleted them: a cascade runs with the owner's rights. The application deletes from three tables
only, and nothing on those is the record: items of an agenda, material of a meeting, items of a draft
pack. Everywhere else it loses the right, and on tables that come later it never gets it.

Two gaps in the locks of 0040 are closed as well: a position could be moved off a settled decision to
another one, and a settled decision or final minutes could be given another id.

Revision ID: 0042_keep_the_record
Revises: 0041_execution
Create Date: 2027-01-02
"""
from alembic import op

revision = "0042_keep_the_record"
down_revision = "0041_execution"
branch_labels = None
depends_on = None

_DELETED_BY_THE_APP = "agenda_item, board_pack_item, meeting_document"
_HAD_DELETE = (
    "acl_grant, alembic_version, board_member, board_pack, chunk, commitment, commitment_update, document, "
    "entity_conflict, extraction_failure, meeting, meeting_note, membership_request, node_version, "
    "note_suggestion, proposed_change, query_log, resolution, resolution_vote"
)
_SETTLED = "SELECT 1 FROM decision WHERE id = {} AND status <> 'proposed'"


def _stance_lock(also: str) -> None:
    op.execute(
        f"""
        CREATE OR REPLACE FUNCTION keep_settled_stance() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF (NEW.decision_id, NEW.person_name, NEW.stance, NEW.comment, NEW.workspace_id)
                   IS NOT DISTINCT FROM (OLD.decision_id, OLD.person_name, OLD.stance, OLD.comment, OLD.workspace_id) THEN
                    RETURN NEW;
                END IF;
                {also}
            END IF;
            IF EXISTS ({_SETTLED.format('NEW.decision_id')}) THEN
                RAISE EXCEPTION 'decision % is settled and takes no positions', NEW.decision_id
                    USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$
        """
    )


def upgrade() -> None:
    op.execute("REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM callosum_app")
    op.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE DELETE ON TABLES FROM callosum_app")
    op.execute(f"GRANT DELETE ON {_DELETED_BY_THE_APP} TO callosum_app")
    _stance_lock(
        f"""IF EXISTS ({_SETTLED.format('OLD.decision_id')}) THEN
                    RAISE EXCEPTION 'decision % is settled and keeps its positions', OLD.decision_id
                        USING ERRCODE = 'restrict_violation';
                END IF;"""
    )
    op.execute(
        """
        CREATE FUNCTION keep_id() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a record keeps its id' USING ERRCODE = 'restrict_violation';
        END $$
        """
    )
    for table in ("decision", "minutes"):
        op.execute(
            f"CREATE TRIGGER keep_id BEFORE UPDATE OF id ON {table} FOR EACH ROW"
            " WHEN (NEW.id <> OLD.id) EXECUTE FUNCTION keep_id()"
        )


def downgrade() -> None:
    for table in ("decision", "minutes"):
        op.execute(f"DROP TRIGGER keep_id ON {table}")
    op.execute("DROP FUNCTION keep_id()")
    _stance_lock("")
    op.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT DELETE ON TABLES TO callosum_app")
    op.execute(f"GRANT DELETE ON {_HAD_DELETE} TO callosum_app")
