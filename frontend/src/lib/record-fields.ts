import type { RecordField, RecordFieldAction } from "@/components/record-dialog";
import { namedApart, type BoardMember } from "@/lib/board-members";
import { COMMITMENT_STATUS_LABEL, COMMITMENT_TRANSITIONS, type Commitment, type CommitmentStatus } from "@/lib/commitments";
import { DECISION_LOCKED_MEETING_STATUSES, DECISION_STATUS_LABEL, DECISION_TRANSITIONS, takesWork, type Decision } from "@/lib/decisions";
import { dayKey } from "@/lib/calendar";
import { isScheduled, type Meeting } from "@/lib/meetings";
import { formatDate, toldApart } from "@/lib/utils";

/** What each form asks. Shared by the pages and the assistant panel, so both ask the same. */

export const openMeetingsOf = (meetings: Meeting[]) => meetings.filter((m) => !DECISION_LOCKED_MEETING_STATUSES.has(m.status));

const decisionsForWork = (decisions: Pick<Decision, "id" | "title" | "status">[], value?: string, onNew?: RecordFieldAction["onPress"]): RecordField => ({
  name: "decision_id", label: "Decision it belongs to", kind: "select", required: true, value,
  hint: "Every commitment carries out a decision.",
  action: onNew && { label: "None fits? Add the decision", onPress: onNew },
  options: toldApart(decisions.filter(takesWork), (d) => d.title, (d) => DECISION_STATUS_LABEL[d.status].toLowerCase()),
});

/** With `decisions`, it also asks which one the work comes from. A correction does not: that never moves. */
export const commitmentFields = (members: BoardMember[], was?: Partial<Commitment> | null, decisions?: Pick<Decision, "id" | "title" | "status">[], onNewDecision?: RecordFieldAction["onPress"]): RecordField[] => [
  { name: "title", label: "What will be done", required: true, value: was?.title, maxLength: 200 },
  {
    name: "owner_board_member_id", label: "Owner", kind: "select", required: true, value: was?.owner_board_member_id,
    // Someone who has left cannot take on work, but still shows as the owner they were.
    options: namedApart(members.filter((m) => m.active || m.id === was?.owner_board_member_id)),
  },
  ...(decisions ? [decisionsForWork(decisions, was?.decision_id, onNewDecision)] : []),
  { name: "due_date", label: "Due date", kind: "date", value: was?.due_date, warn: (day) => day !== "" && day !== was?.due_date && day < dayKey(new Date()) && "That day has passed." },
  { name: "accountable_team", label: "Team", value: was?.accountable_team },
  { name: "detail", label: "Detail", kind: "long", value: was?.detail },
];

export const progressFields = (commitment: Pick<Commitment, "status">, to?: CommitmentStatus, mayCancel = true): RecordField[] => [
  { name: "note", label: "What happened", kind: "long", required: true },
  {
    name: "new_status", label: "New status", kind: "select", value: to,
    options: COMMITMENT_TRANSITIONS[commitment.status].filter((s) => mayCancel || s !== "cancelled").map((s) => ({ id: s, label: COMMITMENT_STATUS_LABEL[s] })),
    // The rule is the record's: finished work has a start.
    hint: COMMITMENT_TRANSITIONS[commitment.status].includes("completed") ? undefined : "Is it done already? Save it as In progress first, and then as Completed.",
  },
];

export const outcomeFields: RecordField[] = [{
  name: "new_status", label: "What did the board decide?", kind: "select", required: true,
  options: DECISION_TRANSITIONS.proposed.map((s) => ({ id: s, label: DECISION_STATUS_LABEL[s] })),
}];

/** Nobody has decided anything at a meeting that is still to come, and an outcome stays. */
const tooEarly = (meeting?: Meeting) =>
  !!meeting && isScheduled(meeting) && dayKey(new Date(meeting.scheduled_start)) > dayKey(new Date())
  && `${meeting.title} is planned for ${formatDate(meeting.scheduled_start)}, which has not come yet. An outcome cannot be undone.`;

/** On a decision already recorded: the outcome, and from when it holds. */
export const settleFields = (meeting?: Meeting): RecordField[] => [
  {
    ...outcomeFields[0], warn: (chosen) => chosen !== "" && tooEarly(meeting),
    ...(meeting?.status === "cancelled" && {
      options: outcomeFields[0].options!.filter((o) => o.id === "deferred" || o.id === "withdrawn"),
      hint: "The meeting was cancelled, so the board settled nothing there. Defer it to take it up at another meeting.",
    }),
  },
  ...(meeting?.status === "cancelled" ? [] : [{ name: "effective_date", label: "Effective date", kind: "date", hint: "Only kept if the decision passed. Leave it empty to keep the date on record." } as const]),
];

/** For a decision that is only now written down. */
export const settledField = (meetings: Meeting[]): RecordField => ({
  ...outcomeFields[0], label: "Outcome", required: false,
  warn: (chosen, values) => chosen !== "" && tooEarly(meetings.find((m) => m.id === values.meeting_id)),
  hint: "Leave it empty if the board has not decided yet. An outcome cannot be undone, only replaced by a new decision.",
});

export const meetingField = (openMeetings: Meeting[], value?: string): RecordField => ({
  name: "meeting_id", label: "Meeting", kind: "select", required: true,
  hint: "Meetings that are completed or cancelled are not listed: their record is closed.", value,
  options: toldApart(openMeetings, (m) => m.title, (m) => (m.scheduled_start ? formatDate(m.scheduled_start) : "no day yet")),
});

/** Title and rationale first: the rest can wait. Without `members` there is nobody to choose as owner. */
export const decisionFields = (was?: Partial<Decision> | null, titleName = "title", titleLabel = "Decision", members: BoardMember[] = []): RecordField[] => [
  { name: titleName, label: titleLabel, required: true, value: was?.title },
  { name: "rationale", label: "Rationale", kind: "long", value: was?.rationale },
  { name: "topic", label: "Topic", value: was?.topic },
  { name: "requested_approval", label: "Approval asked for", value: was?.requested_approval },
  ...(members.length === 0 ? [] : [{
    name: "owner_board_member_id", label: "Owner", kind: "select" as const, value: was?.owner_board_member_id,
    options: namedApart(members.filter((m) => m.active || m.id === was?.owner_board_member_id)),
  }]),
  { name: "effective_date", label: "Effective date", kind: "date", value: was?.effective_date },
];
