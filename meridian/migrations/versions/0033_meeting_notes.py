"""meeting_note and note_suggestion: consent-governed notes and what the model drew from them (P6-A)

`meeting_note` ties a source document to the meeting it records and says how the people in
the room agreed to that. It is written in the transaction that commits the document
(`documents.intake_document(alongside=...)`), so notes without a consent record cannot exist.

`note_suggestion` is a queue, not a record. A row is what a model proposed, with the exact
span of the notes that supports it. The board's record is `decision`, `decision_stance` and
`commitment`, and only `notes.approve_suggestion` copies anything there. The
`note_suggestion_decided_together` CHECK makes the database refuse an approved row with no
named person behind it.

The model's own wording (`suggested_text`) is never overwritten. What the reviewer approved
is `final_text`, so the two can always be compared.

`unread_chunk_ids` holds the parts of the notes the model has not read. It starts as all of
them, a failed part stays in it, and a retry reads only what is left.

No DEFAULT on `workspace_id` (#196). Foreign keys are composite, as `0019` requires. The two
audit vocabularies are written out rather than imported, per `0023`.

Revision ID: 0033_meeting_notes
Revises: 0032_agenda_item_source
Create Date: 2026-12-23
"""
from alembic import op

revision = "0033_meeting_notes"
down_revision = "0032_agenda_item_source"
branch_labels = None
depends_on = None

_PREDICATE = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"
_TABLES = ("meeting_note", "note_suggestion")

_AGGREGATE_TYPES_BEFORE = (
    "('meeting', 'agenda_item', 'document', 'decision', 'board_pack', 'minutes', "
    "'board_member', 'resolution', 'commitment', 'audit', 'membership', "
    "'membership_request')"
)
_AGGREGATE_TYPES_AFTER = (
    "('meeting', 'agenda_item', 'document', 'decision', 'board_pack', 'minutes', "
    "'board_member', 'resolution', 'commitment', 'audit', 'membership', "
    "'membership_request', 'meeting_note', 'note_suggestion')"
)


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
        CREATE TABLE meeting_note (
            id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id         UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            meeting_id           UUID NOT NULL,
            document_id          UUID NOT NULL,

            -- How the people in the meeting agreed, in the recorder's words, and who says so.
            consent_note         TEXT NOT NULL CHECK (btrim(consent_note) <> ''),
            consent_recorded_by  UUID NOT NULL REFERENCES principal(id),

            status               TEXT NOT NULL DEFAULT 'pending'
                                     CHECK (status IN ('pending', 'done', 'failed')),
            unread_chunk_ids     UUID[] NOT NULL,
            created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

            CONSTRAINT meeting_note_id_workspace_uq UNIQUE (id, workspace_id),
            CONSTRAINT uq_meeting_note_document UNIQUE (workspace_id, document_id),
            CONSTRAINT meeting_note_meeting_fk
                FOREIGN KEY (meeting_id, workspace_id)
                REFERENCES meeting (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT meeting_note_document_fk
                FOREIGN KEY (document_id, workspace_id)
                REFERENCES document (id, workspace_id) ON DELETE CASCADE
        )
        """
    )
    op.execute("CREATE INDEX ix_meeting_note_meeting ON meeting_note (workspace_id, meeting_id)")

    op.execute(
        """
        CREATE TABLE note_suggestion (
            id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id     UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            note_id          UUID NOT NULL,

            kind             TEXT NOT NULL CHECK (kind IN ('decision', 'action', 'position')),
            suggested_text   TEXT NOT NULL,
            -- Who the notes name, as the notes spell it. A hint for the reviewer, never an owner.
            person           TEXT,
            stance           TEXT CHECK (stance IN ('SUPPORTED', 'OPPOSED')),

            -- `document.raw_text[start_char:end_char] == quote`.
            quote            TEXT NOT NULL CHECK (quote <> ''),
            start_char       INT NOT NULL,
            end_char         INT NOT NULL,

            provider         TEXT NOT NULL,
            model            TEXT NOT NULL,
            prompt_version   TEXT NOT NULL,

            status           TEXT NOT NULL DEFAULT 'pending',
            final_text       TEXT,
            reason           TEXT,
            decided_by       UUID REFERENCES principal(id),
            decided_at       TIMESTAMPTZ,
            -- The decision, commitment or decision_stance this became; `kind` says which.
            result_id        UUID,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

            CONSTRAINT note_suggestion_note_fk
                FOREIGN KEY (note_id, workspace_id)
                REFERENCES meeting_note (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT note_suggestion_span_check
                CHECK (start_char >= 0 AND end_char > start_char),
            CONSTRAINT note_suggestion_decided_together CHECK (
                (status = 'pending'  AND decided_by IS NULL AND decided_at IS NULL
                                     AND result_id IS NULL AND final_text IS NULL)
             OR (status = 'approved' AND decided_by IS NOT NULL AND decided_at IS NOT NULL
                                     AND result_id IS NOT NULL AND final_text IS NOT NULL)
             OR (status = 'rejected' AND decided_by IS NOT NULL AND decided_at IS NOT NULL
                                     AND result_id IS NULL AND final_text IS NULL)
            )
        )
        """
    )
    op.execute("CREATE INDEX ix_note_suggestion_note ON note_suggestion (workspace_id, note_id)")

    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY tenant_isolation ON {table} FOR ALL "
            f"USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})"
        )
        # Never DELETE: a rejected suggestion stays available for analysis (FR-DEC-04).
        op.execute(f"GRANT SELECT, INSERT, UPDATE ON {table} TO callosum_app")

    _set_aggregate_types(_AGGREGATE_TYPES_AFTER)


def downgrade() -> None:
    # Rows naming the two new aggregates violate the narrower CHECK, so they go first (as `0031`).
    op.execute("DELETE FROM audit_event WHERE aggregate_type IN ('meeting_note', 'note_suggestion')")
    _set_aggregate_types(_AGGREGATE_TYPES_BEFORE)
    op.execute("DROP TABLE IF EXISTS note_suggestion")
    op.execute("DROP TABLE IF EXISTS meeting_note")
