"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Pencil, Trash2 } from "lucide-react";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";
import { agendaApi, totalMinutes, type AgendaItem, type AgendaItemPatch } from "@/lib/agenda";

/**
 * The meeting's agenda, editable. The list shows what the server reported; only a removal is
 * answered here, because the server does nothing more than close the gap in the numbers.
 *
 * Items move by buttons, so the keyboard way is the pointer's way. After every change focus is
 * put back on purpose and the change is announced: the row that had focus has moved or gone.
 */
export function AgendaEditor({
  meetingId,
  items,
  onChange,
  sourceNote,
}: {
  meetingId: string;
  items: AgendaItem[];
  onChange: (items: AgendaItem[]) => void;
  /** What an item was raised from. The page renders it: it holds the live records. */
  sourceNote?: (item: AgendaItem) => React.ReactNode;
}) {
  const canEdit = useCanEdit();
  const [newTitle, setNewTitle] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // A fresh, sequenced object per request, so asking twice still re-focuses.
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  // After a removal: focus whichever of the list or the empty state rendered, so it
  // runs after the render that may have unmounted the list (last item removed).
  const [focusList, setFocusList] = useState(0);
  useEffect(() => {
    if (focusList > 0) (listRef.current ?? emptyRef.current)?.focus();
  }, [focusList]);

  /** Resolves true when the write landed, so an edit form stays open (and keeps what
   *  was typed) when it did not. */
  async function run(write: () => Promise<AgendaItem[]>, done: (next: AgendaItem[]) => void) {
    setBusy(true);
    setFailed(null);
    try {
      const next = await write();
      onChange(next);
      done(next);
      return true;
    } catch (e) {
      setFailed(describeFailure(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const move = (index: number, by: -1 | 1) => {
    const item = items[index];
    const ids = items.map((i) => i.id);
    [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
    return run(
      () => agendaApi.reorder(meetingId, ids),
      (next) => {
        const at = next.findIndex((i) => i.id === item.id);
        setAnnouncement(`"${item.title}" moved to position ${at + 1} of ${next.length}.`);
        // Keep focus on the button pressed, unless the row reached the end where that
        // button is now disabled; then the opposite one.
        const control = by < 0 ? (at === 0 ? "down" : "up") : at === next.length - 1 ? "up" : "down";
        setFocus(focusRequest(item.id, control));
      },
    );
  };

  const save = (item: AgendaItem, edit: AgendaEdit) => {
    const patch = changedFields(item, edit);
    if (patch === null) return Promise.resolve(true); // nothing changed: no write, no audit event
    return run(
      async () => {
        const updated = await agendaApi.update(item.id, { expected_version: item.version, ...patch });
        return items.map((i) => (i.id === updated.id ? updated : i));
      },
      () => setAnnouncement(`"${edit.title}" saved.`),
    );
  };

  const remove = (item: AgendaItem) =>
    run(
      async () => {
        try {
          await agendaApi.remove(item.id, item.version);
        } catch (e) {
          // Already removed (another tab, another person): the outcome the reader asked
          // for holds, so drop the row rather than leave one the server no longer has.
          if (!(e instanceof ApiError && e.status === 404)) throw e;
        }
        return items
          .filter((i) => i.id !== item.id)
          .map((i) => (i.position > item.position ? { ...i, position: i.position - 1 } : i));
      },
      () => {
        setAnnouncement(`"${item.title}" removed from the agenda.`);
        setFocusList((n) => n + 1);
      },
    );

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const added = await run(
      async () => [...items, await agendaApi.create({ meeting_id: meetingId, title })],
      () => setAnnouncement(`"${title}" added to the agenda.`),
    );
    if (added) setNewTitle("");
  }

  const timed = items.filter((i) => i.duration_minutes !== null).length;

  return (
    <div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {items.length === 0 ? (
        <p ref={emptyRef} tabIndex={-1} className="px-5 pt-2 pb-5 text-sm text-muted-foreground focus-visible:outline-none sm:px-6">
          Nothing is on the agenda yet.
        </p>
      ) : (
        <>
          <ol
            ref={listRef}
            tabIndex={-1}
            aria-label="Agenda"
            aria-busy={busy || undefined}
            className="mt-1 divide-y divide-border focus-visible:outline-none"
          >
            {items.map((item, index) => (
              <AgendaRow
                key={item.id}
                item={item}
                first={index === 0}
                last={index === items.length - 1}
                disabled={busy}
                focus={focus?.id === item.id ? focus : null}
                onMove={(by) => move(index, by)}
                onSave={(edit) => save(item, edit)}
                onRemove={() => remove(item)}
                note={sourceNote?.(item)}
              />
            ))}
          </ol>
          <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground sm:px-6">
            {totalMinutes(items)} min planned across {timed} of {items.length} items.
            {timed < items.length && " Untimed items are not counted."}
          </p>
        </>
      )}
      {canEdit && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2 border-t border-border px-5 py-5 sm:px-6">
          <label className="min-w-0 flex-[1_1_12rem] text-sm font-medium text-foreground">
            New agenda item
            <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Budget for next year" className="mt-1.5 font-normal" />
          </label>
          <Button type="submit" variant="secondary" disabled={busy || newTitle.trim() === ""}>
            Add item
          </Button>
        </form>
      )}
      {failed && (
        <p role="alert" className="px-5 pb-5 text-sm text-danger-emphasis sm:px-6">
          {failed}
        </p>
      )}
    </div>
  );
}

type Control = "up" | "down" | "edit" | "remove";
type FocusRequest = { id: string; control: Control; seq: number };
let focusSeq = 0;
const focusRequest = (id: string, control: Control): FocusRequest => ({ id, control, seq: ++focusSeq });
type AgendaEdit = { title: string; duration_minutes: number | null; presenter: string | null };

/** Only the fields that differ, so the audit trail's `changed_fields` (#227) records what
 *  the reader actually changed. Null when nothing did. */
export function changedFields(item: AgendaItem, edit: AgendaEdit): Omit<AgendaItemPatch, "expected_version"> | null {
  const patch: Omit<AgendaItemPatch, "expected_version"> = {};
  if (edit.title !== item.title) patch.title = edit.title;
  if (edit.duration_minutes !== item.duration_minutes) patch.duration_minutes = edit.duration_minutes;
  if (edit.presenter !== (item.presenter?.trim() || null)) patch.presenter = edit.presenter;
  return Object.keys(patch).length === 0 ? null : patch;
}

function describeFailure(e: unknown): string {
  if (!(e instanceof ApiError)) return "Could not reach the server.";
  if (e.isStale) return "Someone else changed the agenda. Reload the page to see the latest version.";
  // agenda.py locks the agenda for in_progress, completed and cancelled meetings.
  if (e.isUnretryableConflict)
    return "The agenda can no longer change: the meeting is in progress, completed or cancelled.";
  return serverMessage(e);
}

function AgendaRow({
  item,
  first,
  last,
  disabled,
  focus,
  onMove,
  onSave,
  onRemove,
  note,
}: {
  item: AgendaItem;
  first: boolean;
  last: boolean;
  disabled: boolean;
  focus: FocusRequest | null;
  onMove: (by: -1 | 1) => void;
  onSave: (edit: AgendaEdit) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
  note?: React.ReactNode;
}) {
  const canEdit = useCanEdit();
  const [mode, setMode] = useState<"view" | "edit" | "confirm-remove">("view");
  const [returnTo, setReturnTo] = useState<FocusRequest | null>(null);
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);

  // The newer of the parent's request (after a move) and this row's own (after an edit).
  const request = !focus ? returnTo : !returnTo ? focus : focus.seq > returnTo.seq ? focus : returnTo;
  useEffect(() => {
    if (!request || mode !== "view") return;
    ({ up: upRef, down: downRef, edit: editRef, remove: removeRef })[request.control].current?.focus();
  }, [request, mode]);

  useEffect(() => {
    if (mode === "confirm-remove") keep.current?.focus();
  }, [mode]);

  const back = (control: Control) => {
    setMode("view");
    setReturnTo(focusRequest(item.id, control));
  };

  if (mode === "edit") {
    return (
      <li className="@container px-5 py-5 sm:px-6">
        <EditForm
          item={item}
          disabled={disabled}
          onCancel={() => back("edit")}
          onSave={async (edit) => {
            if (await onSave(edit)) back("edit");
          }}
        />
      </li>
    );
  }

  return (
    <li>
      <Entry
        className="py-4"
        margin={
          <>
            <span>Item {item.position}</span>
            <span>{item.duration_minutes !== null ? `${item.duration_minutes} min` : "Untimed"}</span>
            {item.presenter?.trim() && <span className="break-words">{item.presenter}</span>}
          </>
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-[1_1_12rem]">
            <p className="font-semibold break-words text-foreground">{item.title}</p>
            {note}
          </div>
          {mode === "confirm-remove" ? (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove "${item.title}"?`}>
              <span className="text-sm text-foreground">Remove this item?</span>
              <Button ref={keep} variant="secondary" size="sm" onClick={() => back("remove")}>
                Keep
              </Button>
              <Button variant="danger" size="sm" disabled={disabled} onClick={onRemove}>
                Remove
              </Button>
            </div>
          ) : canEdit && !item.restricted && (
            <div className="-ml-2 flex shrink-0 items-center">
              <Button ref={upRef} variant="ghost" size="sm" className="px-2 max-sm:px-3.5" disabled={disabled || first} onClick={() => onMove(-1)} aria-label={`Move "${item.title}" up`}>
                <ChevronUp />
              </Button>
              <Button ref={downRef} variant="ghost" size="sm" className="px-2 max-sm:px-3.5" disabled={disabled || last} onClick={() => onMove(1)} aria-label={`Move "${item.title}" down`}>
                <ChevronDown />
              </Button>
              <Button ref={editRef} variant="ghost" size="sm" className="px-2 max-sm:px-3.5" disabled={disabled} onClick={() => setMode("edit")} aria-label={`Edit "${item.title}"`}>
                <Pencil />
              </Button>
              <Button ref={removeRef} variant="ghost" size="sm" className="px-2 max-sm:px-3.5" disabled={disabled} onClick={() => setMode("confirm-remove")} aria-label={`Remove "${item.title}"`}>
                <Trash2 />
              </Button>
            </div>
          )}
        </div>
      </Entry>
    </li>
  );
}

function EditForm({
  item,
  disabled,
  onCancel,
  onSave,
}: {
  item: AgendaItem;
  disabled: boolean;
  onCancel: () => void;
  onSave: (edit: AgendaEdit) => Promise<void>;
}) {
  const [title, setTitle] = useState(item.title);
  const [minutes, setMinutes] = useState(item.duration_minutes?.toString() ?? "");
  const [presenter, setPresenter] = useState(item.presenter ?? "");
  const [asking, setAsking] = useState(false);
  const changed = title !== item.title || minutes !== (item.duration_minutes?.toString() ?? "") || presenter !== (item.presenter ?? "");
  const leave = () => (changed ? setAsking(true) : onCancel());

  const parsed = minutes.trim() === "" ? null : Number(minutes);
  const minutesValid = parsed === null || (Number.isInteger(parsed) && parsed > 0);
  const titleValid = title.trim() !== "";

  return (
    <form
      className="grid gap-3 @lg:grid-cols-[minmax(0,1fr)_6rem_10rem]"
      onKeyDown={(e) => {
        if (e.key === "Escape") leave();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!titleValid || !minutesValid) return;
        void onSave({
          title: title.trim(),
          duration_minutes: parsed,
          presenter: presenter.trim() || null,
        });
      }}
    >
      <label className="text-sm font-medium text-foreground">
        Title
        {/* autoFocus: focus moves into the form the reader just opened. */}
        <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} error={!titleValid} required className="mt-1.5 font-normal" />
      </label>
      <label className="text-sm font-medium text-foreground">
        Minutes
        <Input
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          inputMode="numeric"
          error={!minutesValid}
          placeholder="Untimed"
          className="mt-1.5 font-normal"
        />
      </label>
      <label className="text-sm font-medium text-foreground">
        Presenter
        <Input value={presenter} onChange={(e) => setPresenter(e.target.value)} placeholder="None" className="mt-1.5 font-normal" />
      </label>
      {!minutesValid && (
        <p role="alert" className="text-sm text-danger-emphasis @lg:col-span-3">
          Minutes must be a whole number above zero, or empty for an untimed item.
        </p>
      )}
      {asking ? (
        <div role="group" aria-label="Unsaved text" className="flex flex-wrap items-center gap-2 @lg:col-span-3">
          <p role="alert" className="text-sm text-foreground">Discard what you typed?</p>
          <Button type="button" variant="secondary" size="sm" autoFocus onClick={() => setAsking(false)}>Keep editing</Button>
          <Button type="button" variant="danger" size="sm" onClick={onCancel}>Discard</Button>
        </div>
      ) : <div className="flex gap-2 @lg:col-span-3">
        <Button type="submit" size="sm" loading={disabled} disabled={!titleValid || !minutesValid}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={leave}>
          Cancel
        </Button>
      </div>}
    </form>
  );
}
