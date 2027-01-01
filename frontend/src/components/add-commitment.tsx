"use client";

import { useEffect, useState } from "react";
import { RecordDialog } from "@/components/record-dialog";
import type { BoardMember } from "@/lib/board-members";
import { commitmentsApi, type Commitment, type CommitmentCreate } from "@/lib/commitments";
import { decisionsApi, type DecisionBrief, type DecisionCreate } from "@/lib/decisions";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { commitmentFields, decisionFields, meetingField, openMeetingsOf } from "@/lib/record-fields";
import { announceSaved } from "@/lib/saved";

type Start = Partial<Commitment>;

/**
 * Adds a commitment. It always belongs to a decision, and often the promise is made before anybody has
 * recorded one, so the decision can be added from here: the form gives way to it, and comes back as it was
 * left with that decision chosen.
 */
export function AddCommitment({ members, decisions, start, onAdded, onStale, onClose }: {
  members: BoardMember[];
  decisions: DecisionBrief[];
  /** What is known already. */
  start?: Start & { /** Named as the owner, and nobody on the board. */ stranger?: string };
  onAdded: (added: Commitment) => Promise<void> | void;
  onStale?: () => void;
  onClose: () => void;
}) {
  const [all, setAll] = useState(decisions);
  const [made, setMade] = useState<DecisionBrief | null>(null);
  /** What was typed before the decision was asked for. */
  const [held, setHeld] = useState<Start | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [meetings, setMeetings] = useState<Meeting[]>([]);

  useEffect(() => {
    let live = true;
    // Without them only the way to a new decision is missing.
    meetingsApi.list().then((list) => live && setMeetings(openMeetingsOf(list)), () => {});
    return () => {
      live = false;
    };
  }, []);

  if (deciding) {
    return (
      <RecordDialog
        key="decision"
        title="Add the decision first"
        saveLabel="Add decision"
        description="It is recorded as proposed, and everyone in this workspace can read it. Then you are back at your commitment."
        fields={[meetingField(meetings, meetings.length === 1 ? meetings[0].id : undefined), ...decisionFields(null, "title", "Decision", members)]}
        onSave={async (values) => {
          const decision = await decisionsApi.create(values as DecisionCreate);
          setAll([decision, ...all]);
          setMade(decision);
          setHeld({ ...held, decision_id: decision.id });
          setDeciding(false);
          announceSaved();
        }}
        onClose={() => setDeciding(false)}
      />
    );
  }

  return (
    <RecordDialog
      key="commitment"
      title="Add a commitment"
      saveLabel="Add commitment"
      description={`${made ? `“${made.title}” was added as a proposed decision. ` : ""}Whoever can read the decision can read this.`}
      fields={commitmentFields(members, held ?? start, all, meetings.length === 0 ? undefined : (values) => {
        setHeld(values as Start);
        setDeciding(true);
      }).map((f) => (f.name === "owner_board_member_id" && start?.stranger ? { ...f, hint: `${start.stranger} is not on your People list. Add them there, or choose who answers for it.` } : f))}
      unsaved={held !== null}
      onSave={async (values) => {
        await onAdded(await commitmentsApi.create(values as CommitmentCreate));
      }}
      onStale={onStale}
      onClose={onClose}
    />
  );
}
