"use client";

import { useEffect, useId, useRef, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { serverMessage } from "@/lib/error-text";
import { SaveFailed } from "@/components/ui/save-failed";
import { useKept } from "@/lib/kept";
import { cn } from "@/lib/utils";
import { control, field, label } from "../app/notes/notes-dialog";

/** Leaves the form for something it needs. It is handed what was typed, to bring back. */
export type RecordFieldAction = { label: string; onPress: (values: Record<string, string>) => void };

export type RecordField = {
  name: string;
  label: string;
  kind?: "text" | "email" | "long" | "date" | "select";
  /** What the record says now. Empty when adding one. */
  value?: string | null;
  required?: boolean;
  options?: { id: string; label: string }[];
  /** Said under the field, for what the label cannot say. */
  hint?: string;
  action?: RecordFieldAction;
  /** Writes the field from something already on record, and says so under it. Typed text is replaced only after asking. */
  fill?: { label: string; /** The field that must be chosen first. */ needs?: string; read: (values: Record<string, string>) => Promise<{ value: string; note: string }> };
  /** Filling it in alone is not a change to the record. */
  aside?: boolean;
  /** What to look at again in what was typed. It does not stop anybody. */
  warn?: (value: string, values: Record<string, string>) => string | false | undefined;
  /** Height of a "long" field. */
  rows?: number;
  maxLength?: number;
};

/**
 * Adds or changes one record by hand. With no fields it only asks "are you sure?".
 * A correction sends only what moved, and asks why.
 */
export function RecordDialog({
  title,
  description,
  about,
  record,
  fields,
  correcting = false,
  mustChange = correcting,
  saveLabel = "Save",
  danger = false,
  unsaved = false,
  onSave,
  onStale,
  onClose,
}: {
  title: string;
  description: string;
  /** The record it changes, by its title. Without it nobody can tell which row they pressed. */
  about?: string;
  /** Its id, wherever there is a record: what is typed for it waits for it, and never turns up in the form of another. */
  record?: string;
  fields: RecordField[];
  correcting?: boolean;
  /** Saving it as it was would be a version that says nothing new. */
  mustChange?: boolean;
  saveLabel?: string;
  /** Takes something away from somebody. */
  danger?: boolean;
  /** It opens with text from before, which closing it would lose. */
  unsaved?: boolean;
  /** An empty optional field arrives as `null`. */
  onSave: (values: Record<string, string | null>, reason: string) => Promise<void>;
  /** Somebody else saved first, so what is on the page is out of date. */
  onStale?: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const start = Object.fromEntries(fields.map((f) => [f.name, f.value ?? ""]));
  // Named by the record and by what it says now, so a draft never lands on another one, or on a newer version of this one.
  const { value: draft, set: setDraft, forget, wasKept } = useKept(`${title}:${record}:${JSON.stringify(start)}`, { values: start, reason: "", note: null as { field: string; text: string } | null });
  const { values, reason } = draft;
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [unfilled, setUnfilled] = useState<string | null>(null);
  // An answer that arrives after the form closed must not become a draft of it.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const [failed, setFailed] = useState<React.ReactNode>(null);
  /** The page behind has read their version by now, so a second Save would pass and undo it. */
  const [stale, setStale] = useState(false);
  /** The one the server would not take. */
  const [refused, setRefused] = useState<string | null>(null);
  /** Fields the reader has been in and left. Nobody is told off at the first letter. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());

  const sent = fields.filter((f) => !correcting || values[f.name].trim() !== (f.value ?? ""));
  const badEmail = fields.some((f) => f.kind === "email" && values[f.name].trim() !== "" && !/^\S+@\S+\.\S+$/.test(values[f.name].trim()));
  const needed = [
    ...fields.filter((f) => f.required && values[f.name].trim() === "").map((f) => f.label.toLowerCase()),
    ...(mustChange && fields.every((f) => f.aside || values[f.name].trim() === (f.value ?? "").trim()) ? ["a change"] : []),
    ...(badEmail ? ["a whole email address"] : []),
    ...(correcting && reason.trim() === "" ? ["why you are changing it"] : []),
  ];

  function close() {
    forget();
    onClose();
  }

  async function save() {
    setBusy(true);
    setFailed(null);
    setRefused(null);
    try {
      await onSave(Object.fromEntries(sent.map((f) => [f.name, values[f.name].trim() || null])), reason.trim());
      forget();
    } catch (e) {
      const error = asApiError(e);
      if (error.isStale) {
        setStale(true);
        onStale?.();
      }
      setFailed(
        error.isStale
          ? "Someone else changed this while you were editing. Close this and open it again to see their version."
          : <SaveFailed error={error} />,
      );
      setBusy(false);
      const named = fields.find((f) => f.name === error.field);
      if (named) {
        setRefused(named.name);
        setTimeout(() => document.getElementById(`${id}-${named.name}`)?.focus());
      }
    }
  }

  /** The fields stand still meanwhile, so nothing typed is lost under what arrives. */
  async function fill(f: RecordField) {
    setReplacing(null);
    setUnfilled(null);
    setFilling(true);
    try {
      const { value, note } = await f.fill!.read(values);
      if (!here.current) return;
      setDraft({ ...draft, values: { ...values, [f.name]: value }, note: { field: f.name, text: note } });
      setTimeout(() => document.getElementById(`${id}-${f.name}`)?.focus());
    } catch (e) {
      if (here.current) setUnfilled(serverMessage(asApiError(e)));
    }
    if (here.current) setFilling(false);
  }

  /** Where the keyboard starts: at the first thing still missing. */
  const [first] = useState(() => fields.find((f) => f.required && !values[f.name].trim())?.name);

  const area = cn(control, "h-auto resize-y py-2.5 text-base leading-relaxed");

  return (
    <Dialog
      open
      onClose={close}
      needed={needed}
      failed={failed}
      unsaved={wasKept || unsaved || draft.note !== null}
      title={title}
      description={about ? <><p className="mt-1 mb-1 font-semibold break-words text-foreground">{about}</p>{description}</> : description}
      footer={
        <>
          <DialogCancel />
          <Button variant={danger ? "danger" : "primary"} onClick={save} disabled={needed.length > 0 || filling || stale} loading={busy}>
            {saveLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {wasKept && <p role="status" className="text-sm text-muted-foreground">What you typed before you left is still here.</p>}
        {fields.map((f) => {
          const wrong = f.kind === "email" && badEmail && left.has(f.name);
          const props = {
            id: `${id}-${f.name}`,
            "aria-describedby": [f.hint && `${id}-${f.name}-hint`, (wrong || refused === f.name) && `${id}-${f.name}-wrong`].filter(Boolean).join(" ") || undefined,
            "aria-required": f.required || undefined,
            "aria-invalid": wrong || refused === f.name || undefined,
            "data-first": f.name === first || undefined,
            maxLength: f.maxLength,
            onBlur: () => setLeft(new Set(left).add(f.name)),
            value: values[f.name],
            disabled: filling,
            onChange: (e: { target: { value: string } }) => {
              if (refused === f.name) setRefused(null);
              setDraft({ ...draft, values: { ...values, [f.name]: e.target.value } });
            },
          };
          return (
            <div key={f.name} className={field}>
              <label className={label} htmlFor={props.id}>
                {f.label}
                {!f.required && " (optional)"}
              </label>
              {f.kind === "select" ? (
                <select {...props} className={cn(control, values[f.name] === "" && "text-muted-foreground")}>
                  <option value="">Choose…</option>
                  {f.options?.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
              ) : f.kind === "long" ? (
                <textarea {...props} rows={f.rows ?? 3} className={area} />
              ) : (
                <Input {...props} type={f.kind === "date" || f.kind === "email" ? f.kind : "text"} />
              )}
              {f.hint && <p id={`${id}-${f.name}-hint`} className="text-xs text-muted-foreground">{f.hint}</p>}
              {f.action && <Button size="sm" variant="ghost" className="-my-1 -ml-3 self-start max-sm:-ml-2" disabled={busy} onClick={() => { forget(); f.action!.onPress(values); }}>{f.action.label}</Button>}
              {f.fill && (replacing === f.name ? (
                <div role="group" aria-label={f.fill.label} className="flex flex-wrap items-center gap-2">
                  <p role="status" className="w-full text-sm text-foreground">This replaces what you have written here.</p>
                  <Button key="keep" size="sm" variant="secondary" autoFocus onClick={() => setReplacing(null)}>Keep my text</Button>
                  <Button key="replace" size="sm" variant="danger" onClick={() => fill(f)}>Replace it</Button>
                </div>
              ) : (
                <Button size="sm" variant="secondary" className="self-start" loading={filling} disabled={busy || (!!f.fill.needs && !values[f.fill.needs])} onClick={() => (values[f.name].trim() ? setReplacing(f.name) : fill(f))}>{f.fill.label}</Button>
              ))}
              {f.fill && unfilled && <p role="alert" className="text-sm text-danger-emphasis">No draft was made. {unfilled}</p>}
              {draft.note?.field === f.name && <p role="status" className="text-sm text-muted-foreground">{draft.note.text}</p>}
              {f.warn?.(values[f.name], values) && <p role="status" className="text-sm text-warning-emphasis">{f.warn(values[f.name], values)}</p>}
              {wrong && <p id={`${id}-${f.name}-wrong`} role="alert" className="text-sm text-danger-emphasis">This is not a whole email address.</p>}
              {!wrong && refused === f.name && <p id={`${id}-${f.name}-wrong`} className="text-sm text-danger-emphasis">This was not accepted. Check it and save again.</p>}
            </div>
          );
        })}
        {correcting && (
          <div className={field}>
            <label className={label} htmlFor={`${id}-reason`}>Why are you changing it?</label>
            <textarea
              id={`${id}-reason`}
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
              className={area}
            />
            <p className="text-xs text-muted-foreground">Your name, the time and the old text are kept with it.</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
