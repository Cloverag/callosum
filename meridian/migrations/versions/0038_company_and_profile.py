"""What a company and a person say about themselves (P6.5-C, P6.5-D, P6.5-F)

`workspace` gains its stage, industry, time zone, how often the board meets, and the privacy level
a form starts on for new documents and notes (FR-WS-01). NULL means nobody has said. The level stops
at 3: 4 cannot be chosen when a document is added (#143).

`principal` gains a job title and a time zone. A person has one of each, whichever workspace they are in.

`0011` and `0013` took every write on both tables from the runtime role, because nothing at runtime
wrote them. That is no longer so. It gets UPDATE back on these columns and the two names only: never
INSERT or DELETE, and never `principal.role`, `clearance` or `email`. Row security still limits it to
its own workspace and the people in it; that a person edits only themselves is `profiles.update_person`.

Revision ID: 0038_company_and_profile
Revises: 0037_attendance
Create Date: 2026-12-27
"""
from alembic import op

revision = "0038_company_and_profile"
down_revision = "0037_attendance"
branch_labels = None
depends_on = None

_AGGREGATE_TYPES_BEFORE = (
    "('meeting', 'agenda_item', 'document', 'decision', 'board_pack', 'minutes', "
    "'board_member', 'resolution', 'commitment', 'audit', 'membership', "
    "'membership_request', 'meeting_note', 'note_suggestion', 'meeting_attendee')"
)
_AGGREGATE_TYPES_AFTER = _AGGREGATE_TYPES_BEFORE[:-1] + ", 'company', 'person')"

_COMPANY = "name, stage, industry, time_zone, board_meets, default_sensitivity, version"
_PERSON = "name, job_title, time_zone"


def _set_aggregate_types(allowed: str) -> None:
    op.execute(
        f"""
        ALTER TABLE audit_event
            DROP CONSTRAINT IF EXISTS audit_event_aggregate_type_check,
            ADD CONSTRAINT audit_event_aggregate_type_check
                CHECK (aggregate_type IN {allowed});
        """
    )


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE workspace
            ADD COLUMN stage TEXT
                CHECK (stage IN ('pre_seed', 'seed', 'series_a', 'series_b', 'later')),
            ADD COLUMN industry TEXT CHECK (btrim(industry) <> ''),
            ADD COLUMN time_zone TEXT CHECK (btrim(time_zone) <> ''),
            ADD COLUMN board_meets TEXT
                CHECK (board_meets IN ('monthly', 'every_two_months', 'quarterly', 'twice_a_year', 'as_needed')),
            ADD COLUMN default_sensitivity INT CHECK (default_sensitivity BETWEEN 0 AND 3),
            ADD COLUMN version INT NOT NULL DEFAULT 1
        """
    )
    op.execute(
        """
        ALTER TABLE principal
            ADD COLUMN job_title TEXT CHECK (btrim(job_title) <> ''),
            ADD COLUMN time_zone TEXT CHECK (btrim(time_zone) <> '')
        """
    )
    op.execute(f"GRANT UPDATE ({_COMPANY}) ON workspace TO callosum_app")
    op.execute(f"GRANT UPDATE ({_PERSON}) ON principal TO callosum_app")
    _set_aggregate_types(_AGGREGATE_TYPES_AFTER)


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): these are the only copies.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM workspace WHERE version > 1)
               OR EXISTS (SELECT 1 FROM principal WHERE num_nonnulls(job_title, time_zone) > 0)
               OR EXISTS (SELECT 1 FROM audit_event WHERE aggregate_type IN ('company', 'person')) THEN
                RAISE EXCEPTION 'a company or a person has filled in a profile; downgrading would delete it';
            END IF;
        END $$;
        """
    )
    _set_aggregate_types(_AGGREGATE_TYPES_BEFORE)
    op.execute(f"REVOKE UPDATE ({_PERSON}) ON principal FROM callosum_app")
    op.execute(f"REVOKE UPDATE ({_COMPANY}) ON workspace FROM callosum_app")
    op.execute("ALTER TABLE principal DROP COLUMN job_title, DROP COLUMN time_zone")
    op.execute(
        """
        ALTER TABLE workspace
            DROP COLUMN stage, DROP COLUMN industry, DROP COLUMN time_zone, DROP COLUMN board_meets,
            DROP COLUMN default_sensitivity, DROP COLUMN version
        """
    )
