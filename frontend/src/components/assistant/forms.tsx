"use client";

import { useEffect, useState } from "react";
import { MeetingForm } from "@/app/calendar/meeting-form";
import { IntakeDialog } from "@/app/documents/intake-dialog";
import { NotesDialog } from "@/app/notes/notes-dialog";
import { AddCommitment } from "@/components/add-commitment";
import { RecordDialog } from "@/components/record-dialog";
import { asApiError } from "@/components/ui/load-failed";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import type { FormId } from "@/lib/commands";
import { addDecision, decisionsApi, takesWork, type DecisionBrief } from "@/lib/decisions";
import { graphApi, relation, sidesOn } from "@/lib/graph";
import { loadFailedText } from "@/lib/error-text";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { NOTES_CLOSED_MEETING_STATUSES } from "@/lib/notes";
import { readWork } from "@/lib/read-work";
import { decisionFields, settledField, meetingField, openMeetingsOf } from "@/lib/record-fields";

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

type Lists = { meetings: Meeting[]; decisions: DecisionBrief[]; members: BoardMember[]; /** The meeting a document says this decision was made in. */ madeIn?: string; /** Who took a side on it, in the documents. */ said?: string };

function NeedsLists({ form, title, onSaved, onClose, onBlocked }: Props) {
  const [lists, setLists] = useState<Lists | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([meetingsApi.list(), decisionsApi.brief(), boardMembersApi.list(), form === "decision" && title ? graphApi.get().catch(() => null) : null]).then(
      ([meetings, decisions, members, graph]) => {
        if (!live) return;
        if (form === "commitment" && !decisions.some(takesWork) && openMeetingsOf(meetings).length === 0) onBlocked("A commitment belongs to a decision, a decision belongs to a meeting, and every meeting has ended. Schedule one first.");
        else if (form === "commitment" && members.length === 0) onBlocked("A commitment needs an owner. Add the board’s members under People first.");
        else if (form === "decision" && openMeetingsOf(meetings).length === 0) onBlocked("A decision belongs to a meeting, and every meeting has ended. Schedule one first.");
        else if (form === "notes" && meetings.every((m) => NOTES_CLOSED_MEETING_STATUSES.has(m.status))) onBlocked("Notes belong to a meeting, and every meeting has ended. Schedule one first.");
        else {
          const said = graph?.edges.find((e) => e.relation === "MADE_IN" && e.sourceLabel.toLowerCase() === title.toLowerCase())?.targetLabel;
          const sides = sidesOn(graph, [title]).map((e) => `${e.sourceLabel} ${relation(e.relation)} it: “${e.quote}”.`).join(" ");
          setLists({ meetings, decisions, members, said: sides, madeIn: openMeetingsOf(meetings).find((m) => m.title === said)?.id });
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

  if (form === "commitment") {
    return (
      <AddCommitment
        members={lists.members}
        decisions={lists.decisions}
        start={readWork(title, lists.members.filter((m) => m.active))}
        onAdded={() => { onSaved(); onClose(); }}
        onClose={onClose}
      />
    );
  }
  return (
    <RecordDialog
      title="Add a decision"
      saveLabel="Add decision"
      description={`${lists.said ? `In the documents, ${lists.said} ` : ""}Everyone in this workspace can read it.`}
      fields={[meetingField(openMeetingsOf(lists.meetings), lists.madeIn), ...decisionFields({ title }, "title", "Decision", lists.members), lists.said ? { ...settledField(lists.meetings), required: true, hint: "A document names it as decided. Say how the board settled it: an outcome cannot be undone." } : settledField(lists.meetings)]}
      onSave={async (values) => {
        const half = await addDecision(values);
        onSaved();
        if (half) onBlocked(half);
        else onClose();
      }}
      onClose={onClose}
    />
  );
}
