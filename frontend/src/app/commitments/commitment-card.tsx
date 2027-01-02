"use client";

import Link from "next/link";
import { CopyReminder } from "@/components/copy-reminder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { Monogram } from "@/components/ui/monogram";
import { RecordText } from "@/components/ui/record-text";
import { RecordHistory } from "@/components/record-history";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { cn, formatDate, formatDay } from "@/lib/utils";
import {
  COMMITMENT_STATUS_LABEL,
  COMMITMENT_STATUS_TONE,
  commitmentsApi,
  DECISION_NOTE,
  isOpen,
  isOverdue,
  type Commitment,
  type CommitmentUpdate,
} from "@/lib/commitments";
import type { Channels } from "@/lib/deliveries";
import { Deliveries } from "./deliveries";
import { nameOf, type BoardMember } from "@/lib/board-members";

/**
 * One commitment: when it is due, what it is, who owes it, what happened last, and what was sent.
 */
export function CommitmentCard({
  commitment,
  members,
  today,
  channels,
  onChanged,
  onCorrect,
  onUpdate,
  canSend,
}: {
  commitment: Commitment;
  /** `null` until the directory has loaded, or if it could not be. */
  members: BoardMember[] | null;
  /** The page decides what "today" is, once. */
  today: string;
  /** Which ways of sending are on. `null` until known, and then none is offered. */
  channels: Channels | null;
  /** Something was sent, cancelled or tried again. */
  onChanged: () => unknown;
  /** Absent when the reader may not change it, or the work is closed. */
  onCorrect?: () => void;
  onUpdate?: () => void;
  /** An editor. A director may report on their own work, not send it. */
  canSend: boolean;
}) {
  const overdue = isOverdue(commitment, today);
  const owner = nameOf(commitment.owner_board_member_id, members ?? []);
  const reachable = !!members?.some((m) => m.id === commitment.owner_board_member_id && m.active && m.contact_email);
  const latest = commitment.updates.at(-1);
  const earlier = commitment.updates.slice(0, -1).reverse();
  const update = (u: CommitmentUpdate) => (
    <>
      <RecordText>{u.note}</RecordText>
      <p className="mt-1 text-xs text-muted-foreground">
        {[
          formatDate(u.created_at),
          u.written_by ?? "Name not recorded",
          nameOf(u.author_board_member_id, members ?? []) !== u.written_by && nameOf(u.author_board_member_id, members ?? []) && `said for ${nameOf(u.author_board_member_id, members ?? [])}`,
          u.new_status && `moved to ${COMMITMENT_STATUS_LABEL[u.new_status].toLowerCase()}`,
        ].filter(Boolean).join(", ")}
      </p>
    </>
  );

  return (
    <Entry
      margin={
        <>
          {overdue && <Badge tone="danger">Overdue</Badge>}
          <span>
            {commitment.due_date ? `Due ${formatDay(commitment.due_date)}` : "No due date"}
          </span>
          <Badge tone={COMMITMENT_STATUS_TONE[commitment.status]}>{COMMITMENT_STATUS_LABEL[commitment.status]}</Badge>
          {commitment.completed_at && <span>on {formatDate(commitment.completed_at)}</span>}
          {commitment.sensitivity > 0 && <Badge>{SENSITIVITY_LABEL[commitment.sensitivity]}</Badge>}
        </>
      }
      actions={
        <>
          {canSend && onUpdate && !(channels?.reminder && reachable) && overdue && owner && commitment.due_date && <CopyReminder title={commitment.title} decision={commitment.decision_title} owner={owner} due={commitment.due_date} restricted={commitment.sensitivity > 0} />}
          {onUpdate && <Button size="sm" variant="secondary" onClick={onUpdate} aria-label={`Record update: ${commitment.title}`}>Record update</Button>}
          {onCorrect && <Button size="sm" variant="ghost" onClick={onCorrect} aria-label={`Correct: ${commitment.title}`}>Correct</Button>}
          <RecordHistory
            of={commitment.title}
            key={commitment.version}
            load={() => commitmentsApi.history(commitment.id)}
            labels={{ title: "Title", owner_board_member_id: "Owner", due_date: "Due date", accountable_team: "Team", detail: "Detail" }}
            show={(name, value) =>
              name === "due_date" ? formatDay(value)
              : name === "owner_board_member_id" ? nameOf(value, members ?? []) ?? "Owner not in the visible directory"
              : value
            }
          />
        </>
      }
      aside={
        <>
          <p className="flex items-center gap-3 text-sm break-words">
            {owner && <Monogram name={owner} />}
            <span className="min-w-0">
              {/* A name the reader cannot see is said to be missing, never made up. */}
              <span className="font-medium text-foreground">{owner ?? (members ? "Owner not in the visible directory" : "Owner name not loaded")}</span>
              {commitment.accountable_team && <span className="block text-xs text-muted-foreground">{commitment.accountable_team}</span>}
            </span>
          </p>
          {commitment.decision_title && (
            <p className="mt-3 text-sm text-muted-foreground">
              From the decision{" "}
              <Link href={`/decisions/${commitment.decision_id}`} className="break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{commitment.decision_title}</Link>
              {isOpen(commitment) && DECISION_NOTE[commitment.decision_status!] && (
                <span className="mt-1 block font-medium text-warning-emphasis">{DECISION_NOTE[commitment.decision_status!]}</span>
              )}
            </p>
          )}
        </>
      }
    >
      <h2
        className={cn(
          "text-lg font-semibold leading-snug break-words text-foreground",
          commitment.status === "cancelled" && "text-muted-foreground line-through decoration-1",
        )}
      >
        {commitment.title}
      </h2>
      {commitment.detail && <RecordText className="mt-2">{commitment.detail}</RecordText>}

      {latest && (
        <div className="mt-4">
          <h3 className="mb-1 text-xs font-medium text-foreground">Latest update</h3>
          {update(latest)}
        </div>
      )}
      {earlier.length > 0 && (
        <details className="mt-3">
          <summary className="w-fit cursor-pointer py-1 text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {earlier.length} earlier {earlier.length === 1 ? "update" : "updates"}
          </summary>
          <ol className="mt-2 space-y-4">
            {earlier.map((u) => <li key={u.id}>{update(u)}</li>)}
          </ol>
        </details>
      )}
      <Deliveries commitment={commitment} channels={channels} reachable={reachable} canSend={canSend && !!onUpdate} onChanged={onChanged} />
    </Entry>
  );
}
