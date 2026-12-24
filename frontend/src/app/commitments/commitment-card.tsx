"use client";

import { AlertTriangle, CalendarClock, MessageSquare, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RecordHistory } from "@/components/record-history";
import { SENSITIVITY_LABEL } from "@/lib/documents";
import { cn, formatDate, formatDay } from "@/lib/utils";
import {
  COMMITMENT_STATUS_LABEL,
  COMMITMENT_STATUS_TONE,
  commitmentsApi,
  isOverdue,
  isTerminal,
  type Commitment,
} from "@/lib/commitments";
import { initialsOf, nameOf, type BoardMember } from "@/lib/board-members";

/**
 * One commitment, its owner, its deadline, and the trail of what happened to it.
 *
 * **Nothing about delivery is rendered.** `external_system`, `external_task_id`,
 * `delivery_status` and `delivery_attempts` are inert until P8 — every commitment is
 * `not_dispatched`, because no adapter exists. Showing a "Not dispatched" chip would
 * imply a dispatch feature the product does not have, which is the same reason
 * `signing_state` is absent from the resolutions card.
 *
 * The update trail is the substance. A status without the note that explains it is a
 * field; a status with its reasons is a record, and the backend enforces that by
 * making the note mandatory on every state change.
 */
export function CommitmentCard({
  commitment,
  members,
  today,
  onCorrect,
  onUpdate,
}: {
  commitment: Commitment;
  /** `null` until the directory has loaded, or if it could not be. */
  members: BoardMember[] | null;
  /** The page decides what "today" is, once — see `isOverdue`. */
  today: string;
  /** Absent when the reader may not change it, or the work is closed. */
  onCorrect?: () => void;
  onUpdate?: () => void;
}) {
  const overdue = isOverdue(commitment, today);
  const ownerName = nameOf(commitment.owner_board_member_id, members ?? []);

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            className={cn(
              "text-base font-semibold text-foreground",
              commitment.status === "cancelled" && "text-muted-foreground line-through decoration-1",
            )}
          >
            {commitment.title}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="flex size-5 items-center justify-center rounded-full bg-surface-sunken text-[9px] font-semibold text-muted-foreground"
                aria-hidden
              >
                {ownerName ? initialsOf(ownerName) : "—"}
              </span>
              {/* An unresolved owner renders as a plain statement, never as an
                  invented name. The directory is clearance-scoped. */}
              {ownerName ?? (members ? "Owner not in the visible directory" : "Owner name not loaded")}
            </span>
            {commitment.accountable_team && (
              <>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3" aria-hidden />
                  {commitment.accountable_team}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {commitment.sensitivity > 0 && <Badge>{SENSITIVITY_LABEL[commitment.sensitivity]}</Badge>}
          <Badge tone={COMMITMENT_STATUS_TONE[commitment.status]}>
            {COMMITMENT_STATUS_LABEL[commitment.status]}
          </Badge>
        </div>
      </div>

      {commitment.detail && (
        <p className="mt-3 text-sm text-muted-foreground">{commitment.detail}</p>
      )}

      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {commitment.due_date ? (
          <span
            className={cn(
              "inline-flex items-center gap-1.5",
              overdue ? "font-medium text-danger-emphasis" : "text-muted-foreground",
            )}
          >
            {overdue ? (
              <AlertTriangle className="size-3.5" aria-hidden />
            ) : (
              <CalendarClock className="size-3.5" aria-hidden />
            )}
            Due {formatDay(commitment.due_date)}
            {/* Only outstanding work can be overdue. Completed-late work is late in
                the record, not on the list of things still owed. */}
            {overdue && " — overdue"}
          </span>
        ) : (
          <span className="text-subtle-foreground">No deadline set</span>
        )}
        {commitment.completed_at && (
          <span className="text-muted-foreground">
            Completed {formatDate(commitment.completed_at)}
          </span>
        )}
      </p>

      {commitment.updates.length > 0 && (
        <ol className="mt-4 space-y-3 border-t border-border pt-4">
          {commitment.updates.map((u) => {
            const author = nameOf(u.author_board_member_id, members ?? []);
            return (
              <li key={u.id} className="flex gap-3">
                <MessageSquare
                  className="mt-0.5 size-3.5 shrink-0 text-subtle-foreground"
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground">{u.note}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-subtle-foreground">
                    <span>{formatDate(u.created_at)}</span>
                    {author && (
                      <>
                        <span aria-hidden>·</span>
                        <span>{author}</span>
                      </>
                    )}
                    {/* Only shown when this update actually moved the state. An
                        update that only reported progress carries new_status null. */}
                    {u.new_status && (
                      <Badge tone={COMMITMENT_STATUS_TONE[u.new_status]}>
                        {COMMITMENT_STATUS_LABEL[u.new_status]}
                      </Badge>
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {commitment.status === "blocked" && (
        // Blocked is NOT terminal in the domain — blocked work is expected to resume.
        // Saying so keeps a reader from filing it with the cancelled work.
        <p className="mt-4 text-xs text-subtle-foreground">
          Blocked — still open, and can resume once the blocker clears.
        </p>
      )}
      {isTerminal(commitment.status) && (
        <p className="mt-4 text-xs text-subtle-foreground">
          Closed — this record is history and no longer editable.
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {onUpdate && (
          <Button size="sm" onClick={onUpdate}>
            Record update
          </Button>
        )}
        {onCorrect && (
          <Button size="sm" variant="secondary" onClick={onCorrect}>
            Correct
          </Button>
        )}
        <RecordHistory
          key={commitment.version}
          load={() => commitmentsApi.history(commitment.id)}
          labels={{ title: "Title", owner_board_member_id: "Owner", due_date: "Due date", accountable_team: "Team", detail: "Detail" }}
          show={(name, value) =>
            name === "due_date" ? formatDay(value)
            : name === "owner_board_member_id" ? nameOf(value, members ?? []) ?? "Owner not in the visible directory"
            : value
          }
        />
      </div>
    </Card>
  );
}
