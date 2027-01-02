"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { useCanEdit } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { Input } from "@/components/ui/input";
import { Passage } from "@/components/ui/passage";
import { ReasonField } from "@/app/facts/decide-fact";
import { namedApart, type BoardMember } from "@/lib/board-members";
import { DECISION_STATUS_LABEL, STANCE_LABEL, takesWork, type DecisionBrief } from "@/lib/decisions";
import { SENSITIVITY_LABEL, type Sensitivity } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { KIND_LABEL, notesApi, type Suggestion, type SuggestionApprove } from "@/lib/notes";
import { cn, toldApart } from "@/lib/utils";
import { control, field, label, writing } from "./notes-dialog";

const RECORDED: Record<Suggestion["kind"], string> = {
  decision: "Recorded as a proposed decision",
  action: "Recorded as a commitment",
  position: "Recorded on the decision",
};

/**
 * One suggestion above the words it came from, and the form that turns it into a record.
 *
 * Who, which decision, by when and which side all start empty, even when the notes seem to
 * say. The reviewer states them (FR-LIVE-05).
 */
export function SuggestionItem({
  suggestion: s,
  sensitivity,
  decisions,
  members,
  closed = false,
  again = false,
  onDecided,
}: {
  suggestion: Suggestion;
  /** The notes' level, which what is approved keeps. */
  sensitivity: Sensitivity;
  /** Decisions of the same meeting. */
  decisions: DecisionBrief[];
  members: BoardMember[];
  /** The meeting is over: what the board decided there no longer changes, but there is still work to give out. */
  closed?: boolean;
  /** From corrected notes: the same work can be on record already, from the notes before them. */
  again?: boolean;
  onDecided: (decided: Suggestion) => void;
}) {
  const canEdit = useCanEdit();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(s.suggested_text);
  const [decisionId, setDecisionId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [noDueDate, setNoDueDate] = useState(false);
  const [stance, setStance] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const notYet = () => {
    setRejecting(false);
    row.current?.focus(); // the button that had focus goes
  };

  // A position can only be added while its decision is still open.
  const offered = s.kind === "position" ? decisions.filter((d) => d.status === "proposed") : decisions.filter(takesWork);
  const needed = [
    text.trim() === "" && "text to record",
    s.kind !== "decision" && decisionId === "" && "decision",
    s.kind !== "decision" && memberId === "" && (s.kind === "action" ? "owner" : "person"),
    s.kind === "action" && !noDueDate && dueDate === "" && "due date, or “No due date”",
    s.kind === "position" && stance === "" && "position",
  ].filter((n) => n !== false);

  async function send(action: "approve" | "reject") {
    setBusy(action);
    setError(null);
    try {
      const body: SuggestionApprove = { text: text.trim() };
      if (s.kind !== "decision") Object.assign(body, { decision_id: decisionId, board_member_id: memberId });
      if (s.kind === "action") body.due_date = noDueDate ? null : dueDate;
      if (s.kind === "position") body.stance = stance as "SUPPORTED" | "OPPOSED";
      onDecided(action === "approve" ? await notesApi.approve(s.id, body) : await notesApi.reject(s.id, reason.trim() || null));
      setOpen(false);
      setRejecting(false);
      row.current?.focus(); // the button that had focus has gone
    } catch (e) {
      setError(asApiError(e));
    } finally {
      setBusy(null);
    }
  }

  const late = closed && s.kind !== "action";

  const id = (name: string) => `${name}-${s.id}`;

  return (
    <li ref={row} tabIndex={-1} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus">
      <Entry
        margin={
          <>
            <span>{KIND_LABEL[s.kind]}, suggested by AI</span>
            <Badge tone={s.status === "pending" ? "warning" : s.status === "approved" ? "success" : "neutral"}>
              {s.status === "pending" ? "Not recorded" : s.status === "approved" ? "Approved" : "Rejected"}
            </Badge>
            {s.decided_by && <span className="max-w-full break-words">by {s.decided_by}</span>}
          </>
        }
      >
        <p className="font-semibold break-words text-foreground">{s.final_text ?? s.suggested_text}</p>
        {s.final_text && s.final_text !== s.suggested_text && (
          <p className="mt-0.5 text-sm break-words text-muted-foreground">The AI wrote: {s.suggested_text}</p>
        )}
        {/* Marked: the server keeps a suggestion only when it finds these words in the notes, and
            copies them from there (`suggest` in meridian/notes.py). */}
        <Passage verified quote={s.quote} className="mt-2 max-w-[34rem]" />
        {s.status === "approved" && <p className="mt-2 text-sm text-muted-foreground">{RECORDED[s.kind]}.</p>}

        {late && s.status === "pending" && (
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">This meeting is closed, so its decisions can no longer change. If it matters, put it on the next agenda.</p>
        )}
        {canEdit && s.status === "pending" && !open && !rejecting && (
          <div className="mt-3 flex gap-2">
            {!late && (
              <Button size="sm" variant="secondary" onClick={() => { setOpen(true); row.current?.focus(); }} disabled={busy !== null}>
                Review
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setRejecting(true)}>
              Reject
            </Button>
          </div>
        )}

        {open && (
          <div role="group" aria-label={`Review: ${s.suggested_text}`} className="mt-4 flex flex-col gap-4">
            <div className={field}>
              <label className={label} htmlFor={id("text")}>Text to record</label>
              <textarea
                id={id("text")}
                rows={2}
                maxLength={2000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className={cn(control, writing)}
              />
            </div>

            {s.kind !== "decision" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className={field}>
                  <label className={label} htmlFor={id("decision")}>Decision it belongs to</label>
                  <select
                    id={id("decision")}
                    className={cn(control, decisionId === "" && "text-muted-foreground")}
                    value={decisionId}
                    onChange={(e) => setDecisionId(e.target.value)}
                  >
                    <option value="">Choose a decision…</option>
                    {toldApart(offered, (d) => d.title, (d) => DECISION_STATUS_LABEL[d.status].toLowerCase()).map((d) => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                  {offered.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      {s.kind === "position" ? "No open decision" : "No decision"} for this meeting yet. Approve one first.
                    </p>
                  )}
                </div>
                <div className={field}>
                  <label className={label} htmlFor={id("member")}>{s.kind === "action" ? "Owner" : "Person"}</label>
                  <select
                    id={id("member")}
                    className={cn(control, memberId === "" && "text-muted-foreground")}
                    value={memberId}
                    onChange={(e) => setMemberId(e.target.value)}
                  >
                    <option value="">Choose a person…</option>
                    {namedApart(members).map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    {s.person ? `The notes name ${s.person}.` : "The notes do not name anyone."}{" "}
                    {/* A founder is not on the board's list until somebody puts them there. */}
                    {!(s.person && members.some((m) => m.full_name.toLowerCase().includes(s.person!.toLowerCase()))) && (
                      <>Not in this list? <Link href="/people" className="text-accent-emphasis underline underline-offset-2">Add them to the board</Link>, yourself too.</>
                    )}
                  </p>
                </div>
              </div>
            )}

            {s.kind === "action" && (
              <div className={field}>
                <label className={label} htmlFor={id("due")}>Due date</label>
                <div className="flex flex-wrap items-center gap-4">
                  <Input
                    id={id("due")}
                    type="date"
                    className="w-44"
                    value={noDueDate ? "" : dueDate}
                    disabled={noDueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={noDueDate}
                      onChange={(e) => setNoDueDate(e.target.checked)}
                      className="size-4 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    />
                    No due date
                  </label>
                </div>
              </div>
            )}

            {s.kind === "position" && (
              <div className={field}>
                <label className={label} htmlFor={id("stance")}>Position</label>
                <select
                  id={id("stance")}
                  className={cn(control, "sm:w-60", stance === "" && "text-muted-foreground")}
                  value={stance}
                  onChange={(e) => setStance(e.target.value)}
                >
                  <option value="">Choose a position…</option>
                  <option value="SUPPORTED">{STANCE_LABEL.SUPPORTED}</option>
                  <option value="OPPOSED">{STANCE_LABEL.OPPOSED}</option>
                </select>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              {sensitivity === 0
                ? "Everyone in this workspace can read what you approve."
                : `Marked ${SENSITIVITY_LABEL[sensitivity]}, like the notes. Only people who may read the notes can read what you approve.`}
            </p>
            {again && s.kind === "action" && (
              <p className="text-sm text-warning-emphasis">
                These notes were corrected. If this work is already in <Link href="/commitments" className="underline underline-offset-2">Commitments</Link>, correct it there and reject this, or it is there twice.
              </p>
            )}
            {needed.length > 0 && <p role="status" className="text-sm text-muted-foreground">Still needed: {needed.join(", ")}</p>}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => send("approve")} disabled={needed.length > 0 || busy !== null} loading={busy === "approve"}>
                Approve
              </Button>
              <Button size="sm" variant="secondary" onClick={() => { setOpen(false); setRejecting(true); }} disabled={busy !== null}>
                Reject
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy !== null}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {canEdit && s.status === "pending" && rejecting && (
          <div
            role="group"
            aria-label={`Reject: ${s.suggested_text}`}
            className="mt-3 flex flex-wrap gap-2"
            onKeyDown={(e) => {
              if (e.key !== "Escape" || busy) return;
              e.preventDefault();
              notYet();
            }}
          >
            <p className="w-full text-sm text-foreground">Reject it? It is not recorded.</p>
            <ReasonField value={reason} onChange={setReason} disabled={busy !== null} onEnter={() => send("reject")} />
            <span className="flex w-full gap-2">
              <Button size="sm" variant="secondary" autoFocus disabled={busy !== null} onClick={notYet}>Not yet</Button>
              <Button size="sm" variant="danger" loading={busy === "reject"} onClick={() => send("reject")}>Yes, reject</Button>
            </span>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-danger-emphasis">
            That was not recorded. {serverMessage(error)}
          </p>
        )}
      </Entry>
    </li>
  );
}
