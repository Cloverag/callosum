"""meeting_attendee, and corrections to meeting notes (P6, FR-LIVE-04)

FR-LIVE-04 lets a person create or correct an attendee record and a meeting note, and keeps the
author, the time and the reason. `0035` did that for decisions and commitments.

`meeting_attendee` is who was at one meeting: a board member, or a guest by name. "Absent" is an
answer too, so a missing row means nobody has said. A person records it; no model writes here
(FR-LIVE-05). Changing a row writes a `record_correction`, which now names one of three records.

Notes are a document, and a document is never edited. Corrected notes are a new document with a new
`meeting_note` that says which notes it corrects, who did it and why. The old notes, and what was
approved from them, stay as they were.

No DEFAULT on `workspace_id` (#196). Foreign keys are composite, as `0019` requires. The two audit
vocabularies are written out rather than imported, per `0023`.

Revision ID: 0037_attendance
Revises: 0036_keyword_search
Create Date: 2026-12-27
"""
from alembic import op

revision = "0037_attendance"
down_revision = "0036_keyword_search"
branch_labels = None
depends_on = None

_PREDICATE = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"

_AGGREGATE_TYPES_BEFORE = (
    "('meeting', 'agenda_item', 'document', 'decision', 'board_pack', 'minutes', "
    "'board_member', 'resolution', 'commitment', 'audit', 'membership', "
    "'membership_request', 'meeting_note', 'note_suggestion')"
)
_AGGREGATE_TYPES_AFTER = _AGGREGATE_TYPES_BEFORE[:-1] + ", 'meeting_attendee')"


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
        CREATE TABLE meeting_attendee (
            id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id     UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            meeting_id       UUID NOT NULL,
            board_member_id  UUID,
            guest_name       TEXT CHECK (btrim(guest_name) <> ''),
            attendance       TEXT NOT NULL CHECK (attendance IN ('in_person', 'remote', 'absent')),
            version          INT NOT NULL DEFAULT 1,
            recorded_by      UUID REFERENCES principal(id),
            recorded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

            CONSTRAINT meeting_attendee_id_workspace_uq UNIQUE (id, workspace_id),
            CONSTRAINT meeting_attendee_one_person CHECK (num_nonnulls(board_member_id, guest_name) = 1),
            CONSTRAINT uq_meeting_attendee_member UNIQUE (meeting_id, board_member_id),
            CONSTRAINT meeting_attendee_meeting_fk
                FOREIGN KEY (meeting_id, workspace_id)
                REFERENCES meeting (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT meeting_attendee_member_fk
                FOREIGN KEY (board_member_id, workspace_id)
                REFERENCES board_member (id, workspace_id)
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_meeting_attendee_guest ON meeting_attendee (meeting_id, lower(guest_name))"
        " WHERE guest_name IS NOT NULL"
    )
    op.execute("ALTER TABLE meeting_attendee ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE meeting_attendee FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON meeting_attendee FOR ALL "
        f"USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})"
    )
    # Never DELETE: a name put down by mistake is corrected, and the correction says so.
    op.execute("REVOKE DELETE ON meeting_attendee FROM callosum_app")
    op.execute("GRANT SELECT, INSERT, UPDATE ON meeting_attendee TO callosum_app")

    op.execute(
        """
        ALTER TABLE record_correction
            ADD COLUMN attendee_id UUID,
            DROP CONSTRAINT record_correction_one_record,
            ADD CONSTRAINT record_correction_one_record
                CHECK (num_nonnulls(decision_id, commitment_id, attendee_id) = 1),
            ADD CONSTRAINT record_correction_attendee_fk
                FOREIGN KEY (attendee_id, workspace_id)
                REFERENCES meeting_attendee (id, workspace_id) ON DELETE CASCADE
        """
    )
    op.execute(
        "CREATE INDEX ix_record_correction_attendee_id ON record_correction (attendee_id)"
        " WHERE attendee_id IS NOT NULL"
    )

    op.execute(
        """
        ALTER TABLE meeting_note
            ADD COLUMN corrects_id        UUID,
            ADD COLUMN correction_reason  TEXT CHECK (btrim(correction_reason) <> ''),
            ADD COLUMN corrected_by       UUID REFERENCES principal(id),
            ADD CONSTRAINT meeting_note_corrected_once UNIQUE (corrects_id),
            ADD CONSTRAINT meeting_note_correction_whole
                CHECK (num_nonnulls(corrects_id, correction_reason, corrected_by) IN (0, 3)),
            ADD CONSTRAINT meeting_note_corrects_fk
                FOREIGN KEY (corrects_id, workspace_id)
                REFERENCES meeting_note (id, workspace_id)
        """
    )
    _set_aggregate_types(_AGGREGATE_TYPES_AFTER)


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): these are the only copies.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM meeting_attendee)
               OR EXISTS (SELECT 1 FROM meeting_note WHERE corrects_id IS NOT NULL) THEN
                RAISE EXCEPTION 'attendance or corrected notes exist; downgrading would delete them';
            END IF;
        END $$;
        """
    )
    op.execute("DELETE FROM audit_event WHERE aggregate_type = 'meeting_attendee'")
    _set_aggregate_types(_AGGREGATE_TYPES_BEFORE)
    op.execute(
        "ALTER TABLE meeting_note DROP COLUMN corrects_id, DROP COLUMN correction_reason, DROP COLUMN corrected_by"
    )
    op.execute(
        """
        ALTER TABLE record_correction
            DROP COLUMN attendee_id,
            ADD CONSTRAINT record_correction_one_record CHECK (num_nonnulls(decision_id, commitment_id) = 1)
        """
    )
    op.execute("DROP TABLE meeting_attendee")
