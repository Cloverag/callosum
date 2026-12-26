"use client";

import { useEffect, useState } from "react";
import { MeetingForm } from "@/app/calendar/meeting-form";
import { IntakeDialog } from "@/app/documents/intake-dialog";
import { NotesDialog } from "@/app/notes/notes-dialog";
import { RecordDialog } from "@/components/record-dialog";
import { asApiError } from "@/components/ui/load-failed";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import type { FormId } from "@/lib/commands";
import { commitmentsApi, type CommitmentCreate } from "@/lib/commitments";
import { decisionsApi, takesWork, type Decision, type DecisionCreate } from "@/lib/decisions";
import { graphApi } from "@/lib/graph";
import { loadFailedText } from "@/lib/error-text";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { NOTES_CLOSED_MEETING_STATUSES } from "@/lib/notes";
import { readWork } from "@/lib/read-work";
import { commitmentFields, decisionFields, meetingField, openMeetingsOf } from "@/lib/record-fields";

type Props = {
  form: FormId;
  title: string;
  rest?: string;
  onSaved: () => void;
  onClose: () => void;
  /** Why the form cannot be filled in: something it needs is missing, or did not load. */
  onBlocked: (why: string) => void;
};

/** The same forms the pages use. The panel opens one; a person fills it in and saves it. */
export function AssistantForm({ form, title, rest, onSaved, onClose, onBlocked }: Props) {
  if (form === "meeting") return <MeetingForm open editing={null} defaultTitle={title} said={rest} onSaved={onSaved} onClose={onClose} />;
  if (form === "document") return <IntakeDialog open onIngested={onSaved} onClose={onClose} />;
  return <NeedsLists form={form} title={title} onSaved={onSaved} onClose={onClose} onBlocked={onBlocked} />;
}

type Lists = { meetings: Meeting[]; decisions: Decision[]; members: BoardMember[]; /** The meeting a document says this decision was made in. */ madeIn?: string };

function NeedsLists({ form, title, onSaved, onClose, onBlocked }: Props) {
  const [lists, setLists] = useState<Lists | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([meetingsApi.list(), decisionsApi.list(), boardMembersApi.list(), form === "decision" && title ? graphApi.get().catch(() => null) : null]).then(
      ([meetings, decisions, members, graph]) => {
        if (!live) return;
        if (form === "commitment" && !decisions.some(takesWork)) onBlocked("A commitment belongs to a decision, and there is none to hang it on yet. Record the decision first.");
        else if (form === "commitment" && members.length === 0) onBlocked("A commitment needs an owner. Add the board’s members under People first.");
        else if (form === "decision" && openMeetingsOf(meetings).length === 0) onBlocked("A decision belongs to a meeting, and every meeting has ended. Schedule one first.");
        else if (form === "notes" && meetings.every((m) => NOTES_CLOSED_MEETING_STATUSES.has(m.status))) onBlocked("Notes belong to a meeting, and every meeting has ended. Schedule one first.");
        else {
          const said = graph?.edges.find((e) => e.relation === "MADE_IN" && e.sourceLabel.toLowerCase() === title.toLowerCase())?.targetLabel;
          setLists({ meetings, decisions, members, madeIn: openMeetingsOf(meetings).find((m) => m.title === said)?.id });
        }
      },
      (e) => live && onBlocked(loadFailedText("What this form needs", asApiError(e))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, when the form is asked for.
  }, [form]);

  if (!lists) return null;
  if (form === "notes") return <NotesDialog meetings={lists.meetings} onAdded={() => { onSaved(); onClose(); }} onClose={onClose} />;

  const commitment = form === "commitment";
  return (
    <RecordDialog
      title={commitment ? "Add a commitment" : "Add a decision"}
      saveLabel={commitment ? "Add commitment" : "Add decision"}
      description={commitment ? "Whoever can read the decision can read this." : "It is recorded as proposed. Everyone in this workspace can read it."}
      fields={commitment
        ? commitmentFields(lists.members, readWork(title, lists.members.filter((m) => m.active)), lists.decisions)
        : [meetingField(openMeetingsOf(lists.meetings), lists.madeIn), ...decisionFields({ title })]}
      onSave={async (values) => {
        if (commitment) await commitmentsApi.create(values as CommitmentCreate);
        else await decisionsApi.create(values as DecisionCreate);
        onSaved();
        onClose();
      }}
      onClose={onClose}
    />
  );
}
