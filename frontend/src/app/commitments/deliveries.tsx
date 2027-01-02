"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { asApiError } from "@/components/ui/load-failed";
import { SaveFailed } from "@/components/ui/save-failed";
import { isOpen, type Commitment } from "@/lib/commitments";
import { deliveriesApi, type Channels, type Delivery, type DeliveryKind, type Words } from "@/lib/deliveries";
import { serverMessage } from "@/lib/error-text";
import { formatDate } from "@/lib/utils";

/** The server sends right after it has answered, so what became of it is read a moment later, and again while it is under way. */
const SOON = 4000;
const LOOKS = 10;
const LIVE: Delivery["status"][] = ["waiting", "sending", "delivered", "unclear"];

function state(d: Delivery): string {
  switch (d.status) {
    case "waiting": return d.last_error ? `Not sent yet: ${d.last_error} It is tried again by itself.` : "Waiting to be sent";
    case "sending": return "Being sent";
    case "delivered": return `Sent to ${d.recipient} on ${formatDate(d.finished_at ?? d.confirmed_at)} by ${d.confirmed_by}${d.external_id && !d.external_url ? `. Its number there is ${d.external_id}` : ""}`;
    case "failed": return `Not sent: ${d.last_error}`;
    case "unclear": return `It may or may not have arrived: ${d.last_error}`;
    // No reason when a person cancelled it.
    case "cancelled": return d.last_error ? `Cancelled: ${d.last_error}` : "Cancelled";
  }
}

/**
 * The e-mails and external tasks of one commitment: what happened to each, and, for an editor, sending one.
 * Sending always goes through the words first.
 */
export function Deliveries({ commitment, channels, reachable, canSend, onChanged }: {
  commitment: Commitment;
  /** The owner is on the board and has a contact e-mail. */
  reachable: boolean;
  /** `null` until known, and then nothing is offered. */
  channels: Channels | null;
  /** An editor, on open work. */
  canSend: boolean;
  onChanged: () => unknown;
}) {
  const [words, setWords] = useState<{ kind: DeliveryKind; words: Words } | null>(null);
  const [again, setAgain] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReactNode>(null);

  const moving = commitment.deliveries.some((d) => d.status === "sending" || (d.status === "waiting" && !d.last_error));
  const looks = useRef(0);
  useEffect(() => {
    if (!moving) looks.current = 0;
    if (!moving || looks.current >= LOOKS) return;
    const timer = setTimeout(() => { looks.current += 1; void onChanged(); }, SOON);
    return () => clearTimeout(timer);
  }, [moving, commitment.deliveries, onChanged]);

  const taskName = channels?.task_name ?? "Tasks";
  const open = canSend && isOpen(commitment);
  // What the server would refuse is not offered: a second one on its way, nobody to write to, restricted work elsewhere.
  const offered = !open || !channels ? [] : ([
    channels.reminder && reachable && !commitment.deliveries.some((d) => d.kind === "reminder" && (d.status === "waiting" || d.status === "sending")) && ["reminder", "Send a reminder"],
    channels.task && commitment.sensitivity === 0 && !commitment.deliveries.some((d) => d.kind === "task" && LIVE.includes(d.status)) && ["task", `Send to ${taskName}`],
  ].filter(Boolean) as [DeliveryKind, string][]);

  async function run(what: string, call: () => Promise<unknown>) {
    setBusy(what);
    setFailed(null);
    try {
      await call();
      await onChanged();
      setAgain(null);
    } catch (e) {
      setFailed(<SaveFailed error={asApiError(e)} what="done" />);
    } finally {
      setBusy(null);
    }
  }

  async function look(kind: DeliveryKind) {
    setBusy(kind);
    setFailed(null);
    try {
      setWords({ kind, words: await deliveriesApi.preview(commitment.id, kind) });
    } catch (e) {
      setFailed(serverMessage(asApiError(e)));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!words) return;
    setBusy("send");
    setFailed(null);
    try {
      await deliveriesApi.send(commitment.id, words.kind, words.words);
      setWords(null);
      await onChanged();
    } catch (e) {
      const error = asApiError(e);
      if (error.status === 0 || error.status >= 500) {
        // It can have left before the answer was lost. What was sent is read again, and nobody is invited to press twice.
        setWords(null);
        setFailed("Meridian did not answer, so this may have been sent. Look here in a minute before you send it again.");
        void onChanged();
        return;
      }
      // The words moved on: show the new ones, and let the reader decide again.
      const now = error.isConflict ? await deliveriesApi.preview(commitment.id, words.kind).catch(() => null) : null;
      if (now) setWords({ kind: words.kind, words: now });
      setFailed(<SaveFailed error={error} what="sent" />);
    } finally {
      setBusy(null);
    }
  }

  const close = () => {
    setWords(null);
    setAgain(null);
    setFailed(null);
  };

  // A missing button says nothing about what to do.
  const noAddress = open && channels?.reminder && !reachable;
  if (offered.length === 0 && commitment.deliveries.length === 0 && !noAddress) return null;
  return (
    <div className="mt-4">
      {commitment.deliveries.length > 0 && (
        <ul aria-label="Sent from this commitment" className="space-y-2 text-sm">
          {commitment.deliveries.map((d) => (
            <li key={d.id} className="break-words">
              <span className="font-medium text-foreground">{d.kind === "task" ? `Task in ${taskName === "Tasks" ? d.recipient : taskName}` : "Reminder e-mail"}</span>
              <span className="text-muted-foreground"> · {state(d)}</span>
              {d.external_url?.startsWith("https://") && (
                <>
                  {" "}
                  <a href={d.external_url} target="_blank" rel="noopener noreferrer" className="text-accent-emphasis underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Open the task</a>
                </>
              )}
              {canSend && d.status === "waiting" && (
                <Button size="sm" variant="ghost" className="ml-2" loading={busy === d.id} onClick={() => run(d.id, () => deliveriesApi.cancel(d.id))}>Cancel sending</Button>
              )}
              {canSend && d.kind === "task" && d.status === "unclear" && (
                <Button size="sm" variant="ghost" className="ml-2" loading={busy === d.id} onClick={() => run(d.id, () => deliveriesApi.cancel(d.id))}>I looked, it is not there</Button>
              )}
              {open && (d.status === "failed" || d.status === "unclear") && (
                <Button size="sm" variant="ghost" className="ml-2" loading={busy === d.id} onClick={() => (d.status === "unclear" ? setAgain(d) : run(d.id, () => deliveriesApi.retry(d.id)))}>Send again</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {offered.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {offered.map(([kind, label]) => (
            <Button key={kind} size="sm" variant="secondary" loading={busy === kind} onClick={() => look(kind)} aria-label={`${label}: ${commitment.title}`}>{label}</Button>
          ))}
        </div>
      )}
      {noAddress && <p className="mt-2 text-sm text-muted-foreground">No reminder can be sent: the owner has no email address on the <Link href="/people" className="text-accent-emphasis underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">People page</Link>, or has left the board.</p>}
      {failed && !words && !again && <p role="alert" className="mt-2 text-sm text-danger-emphasis">{failed}</p>}

      {words && (
        <Dialog
          open
          onClose={close}
          title={words.kind === "task" ? `Send a task to ${taskName}?` : "Send this reminder?"}
          description="Nothing is sent until you press Send this. These are the exact words."
          failed={failed}
          footer={
            <>
              <DialogCancel />
              <Button onClick={send} loading={busy === "send"}>Send this</Button>
            </>
          }
        >
          <dl className="space-y-3 text-sm">
            <div><dt className="text-muted-foreground">To</dt><dd className="break-words text-foreground">{words.words.recipient}</dd></div>
            <div><dt className="text-muted-foreground">Subject</dt><dd className="break-words text-foreground">{words.words.subject}</dd></div>
            <div><dt className="text-muted-foreground">Words</dt><dd className="break-words whitespace-pre-wrap text-foreground">{words.words.body}</dd></div>
          </dl>
        </Dialog>
      )}
      {again && (
        <Dialog
          open
          onClose={close}
          title="Send it again?"
          description="It may already have arrived, so it could arrive twice."
          failed={failed}
          footer={
            <>
              <DialogCancel />
              <Button onClick={() => run(again.id, () => deliveriesApi.retry(again.id))} loading={busy === again.id}>Send again</Button>
            </>
          }
        />
      )}
    </div>
  );
}
