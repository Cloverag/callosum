"""The decision record (P7): its missing fields, its evidence, and locks the database keeps itself

FR-DEC-01 names fields a decision could not hold: topic, requested approval, owner, effective date.
All are optional, because unknown must stay unknown. `settled_at` and `settled_by` say when an
outcome was recorded and by whom; `audit_event` knows it too, but who may read that is undecided (D7).

`decision_evidence` is the words in a document that a decision rests on. A person picks them and the
server finds them in the text, so they are always the document's own. A row is never deleted: one
added by mistake is marked as removed.

"Published minutes and decisions are immutable" was a rule of the code alone. Now the database refuses
too: a settled decision keeps its words and its people's positions, final minutes keep their text.
What may still move: the link to a successor, `approved` to `superseded`, the access level, and which
directory entry a name on a position belongs to. `callosum_app` can no longer delete any of them.

`minutes.correction_reason` says why a version replaces the one before. `proposed_change.review_reason`
says why a person decided a fact the way they did.

Revision ID: 0040_decision_record
Revises: 0039_invitations
Create Date: 2027-01-02
"""
from alembic import op

revision = "0040_decision_record"
down_revision = "0039_invitations"
branch_labels = None
depends_on = None

_PREDICATE = "workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid"
_BEFORE = "'proposed', 'approved', 'rejected', 'superseded', 'deferred'"
_TABLES = "decision, decision_stance, minutes"


def _set_statuses(allowed: str) -> None:
    op.execute(
        "ALTER TABLE decision DROP CONSTRAINT decision_status_check, "
        f"ADD CONSTRAINT decision_status_check CHECK (status IN ({allowed}))"
    )


def upgrade() -> None:
    _set_statuses(f"{_BEFORE}, 'withdrawn'")
    op.execute(
        """
        ALTER TABLE decision
            ADD COLUMN topic                 TEXT CHECK (btrim(topic) <> ''),
            ADD COLUMN requested_approval    TEXT CHECK (btrim(requested_approval) <> ''),
            ADD COLUMN owner_board_member_id UUID,
            ADD COLUMN effective_date        DATE,
            ADD COLUMN settled_at            TIMESTAMPTZ,
            ADD COLUMN settled_by            UUID REFERENCES principal(id),
            ADD CONSTRAINT decision_owner_fk
                FOREIGN KEY (owner_board_member_id, workspace_id)
                REFERENCES board_member (id, workspace_id) ON DELETE RESTRICT
        """
    )
    op.execute("CREATE INDEX ix_decision_superseded_by ON decision (superseded_by_id) WHERE superseded_by_id IS NOT NULL")
    # What the trail already knows. The outcome, not the later `superseded`, which has its own action.
    op.execute(
        """
        UPDATE decision d SET settled_at = e.created_at, settled_by = e.actor_principal_id
          FROM (SELECT DISTINCT ON (aggregate_id) aggregate_id, workspace_id, created_at, actor_principal_id
                  FROM audit_event
                 WHERE aggregate_type = 'decision' AND action = 'status_changed'
                 ORDER BY aggregate_id, created_at) e
         WHERE e.aggregate_id = d.id AND e.workspace_id = d.workspace_id AND d.status <> 'proposed'
        """
    )
    op.execute("ALTER TABLE minutes ADD COLUMN correction_reason TEXT CHECK (btrim(correction_reason) <> '')")
    op.execute("ALTER TABLE proposed_change ADD COLUMN review_reason TEXT CHECK (btrim(review_reason) <> '')")

    op.execute(
        """
        CREATE TABLE decision_evidence (
            id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            workspace_id  UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
            decision_id   UUID NOT NULL,
            document_id   UUID NOT NULL,
            -- The document's own words, and where they stand in `document.raw_text`.
            quote         TEXT NOT NULL CHECK (btrim(quote) <> ''),
            quote_start   INT NOT NULL CHECK (quote_start >= 0),
            quote_end     INT NOT NULL,
            added_by      UUID REFERENCES principal(id),
            added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            removed_by    UUID REFERENCES principal(id),
            removed_at    TIMESTAMPTZ,

            CONSTRAINT decision_evidence_span CHECK (quote_end > quote_start),
            CONSTRAINT decision_evidence_decision_fk
                FOREIGN KEY (decision_id, workspace_id) REFERENCES decision (id, workspace_id) ON DELETE CASCADE,
            CONSTRAINT decision_evidence_document_fk
                FOREIGN KEY (document_id, workspace_id) REFERENCES document (id, workspace_id) ON DELETE CASCADE
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX decision_evidence_once ON decision_evidence"
        " (decision_id, document_id, quote_start, quote_end) WHERE removed_at IS NULL"
    )
    op.execute("ALTER TABLE decision_evidence ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE decision_evidence FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON decision_evidence FOR ALL "
        f"USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})"
    )
    op.execute("REVOKE ALL ON decision_evidence FROM callosum_app")
    op.execute("GRANT SELECT, INSERT, UPDATE (removed_by, removed_at) ON decision_evidence TO callosum_app")

    # Before the triggers: the backfill above writes settled decisions.
    op.execute(
        """
        CREATE FUNCTION keep_settled_decision() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF (NEW.title, NEW.rationale, NEW.topic, NEW.requested_approval, NEW.owner_board_member_id,
                NEW.effective_date, NEW.meeting_id, NEW.workspace_id, NEW.settled_at, NEW.settled_by, NEW.created_at)
               IS DISTINCT FROM
               (OLD.title, OLD.rationale, OLD.topic, OLD.requested_approval, OLD.owner_board_member_id,
                OLD.effective_date, OLD.meeting_id, OLD.workspace_id, OLD.settled_at, OLD.settled_by, OLD.created_at)
               -- An agenda item that is deleted takes only its link along.
               OR (NEW.agenda_item_id IS DISTINCT FROM OLD.agenda_item_id AND NEW.agenda_item_id IS NOT NULL)
               OR (NEW.status <> OLD.status AND NOT (OLD.status = 'approved' AND NEW.status = 'superseded'))
            THEN
                RAISE EXCEPTION 'decision % is settled and cannot be changed', OLD.id USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$
        """
    )
    op.execute(
        "CREATE TRIGGER keep_settled BEFORE UPDATE ON decision FOR EACH ROW"
        " WHEN (OLD.status <> 'proposed') EXECUTE FUNCTION keep_settled_decision()"
    )
    op.execute(
        """
        CREATE FUNCTION keep_settled_stance() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' AND (NEW.decision_id, NEW.person_name, NEW.stance, NEW.comment, NEW.workspace_id)
               IS NOT DISTINCT FROM (OLD.decision_id, OLD.person_name, OLD.stance, OLD.comment, OLD.workspace_id) THEN
                RETURN NEW;
            END IF;
            IF EXISTS (SELECT 1 FROM decision WHERE id = NEW.decision_id AND status <> 'proposed') THEN
                RAISE EXCEPTION 'decision % is settled and takes no positions', NEW.decision_id
                    USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$
        """
    )
    op.execute(
        "CREATE TRIGGER keep_settled BEFORE INSERT OR UPDATE ON decision_stance FOR EACH ROW"
        " EXECUTE FUNCTION keep_settled_stance()"
    )
    op.execute(
        """
        CREATE FUNCTION keep_final_minutes() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF (NEW.meeting_id, NEW.body, NEW.status, NEW.version_no, NEW.finalised_at, NEW.correction_reason,
                NEW.workspace_id, NEW.created_at)
               IS DISTINCT FROM
               (OLD.meeting_id, OLD.body, OLD.status, OLD.version_no, OLD.finalised_at, OLD.correction_reason,
                OLD.workspace_id, OLD.created_at)
            THEN
                RAISE EXCEPTION 'minutes % are final and cannot be changed', OLD.id USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$
        """
    )
    op.execute(
        "CREATE TRIGGER keep_final BEFORE UPDATE ON minutes FOR EACH ROW"
        " WHEN (OLD.status = 'final') EXECUTE FUNCTION keep_final_minutes()"
    )
    op.execute(f"REVOKE DELETE ON {_TABLES} FROM callosum_app")


def downgrade() -> None:
    # Nothing is deleted (Devguru, 2026-12-23): these columns and rows are the only copy of what they hold.
    op.execute(
        """
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM decision_evidence)
               OR EXISTS (SELECT 1 FROM decision WHERE status = 'withdrawn'
                          OR num_nonnulls(topic, requested_approval, owner_board_member_id, effective_date) > 0)
               OR EXISTS (SELECT 1 FROM minutes WHERE correction_reason IS NOT NULL)
               OR EXISTS (SELECT 1 FROM proposed_change WHERE review_reason IS NOT NULL) THEN
                RAISE EXCEPTION 'decision records use this migration; downgrading would delete part of them';
            END IF;
        END $$;
        """
    )
    op.execute(f"GRANT DELETE ON {_TABLES} TO callosum_app")
    op.execute("DROP TRIGGER keep_final ON minutes")
    op.execute("DROP TRIGGER keep_settled ON decision_stance")
    op.execute("DROP TRIGGER keep_settled ON decision")
    op.execute("DROP FUNCTION keep_final_minutes(), keep_settled_stance(), keep_settled_decision()")
    op.execute("DROP TABLE decision_evidence")
    op.execute("ALTER TABLE proposed_change DROP COLUMN review_reason")
    op.execute("ALTER TABLE minutes DROP COLUMN correction_reason")
    op.execute("DROP INDEX ix_decision_superseded_by")
    op.execute(
        "ALTER TABLE decision DROP COLUMN topic, DROP COLUMN requested_approval, DROP COLUMN owner_board_member_id,"
        " DROP COLUMN effective_date, DROP COLUMN settled_at, DROP COLUMN settled_by"
    )
    _set_statuses(_BEFORE)
