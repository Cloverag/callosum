"use client";

import { useId, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
  /** What to look at again in what was typed. It does not stop anybody. */
  warn?: (value: string) => string | false | undefined;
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
  const { value: draft, set: setDraft, forget, wasKept } = useKept(`${title}:${record}:${JSON.stringify(start)}`, { values: start, reason: "" });
  const { values, reason } = draft;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<React.ReactNode>(null);
  /** The one the server would not take. */
  const [refused, setRefused] = useState<string | null>(null);
  /** Fields the reader has been in and left. Nobody is told off at the first letter. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());

  const sent = fields.filter((f) => !correcting || values[f.name].trim() !== (f.value ?? ""));
  const badEmail = fields.some((f) => f.kind === "email" && values[f.name].trim() !== "" && !/^\S+@\S+\.\S+$/.test(values[f.name].trim()));
  const needed = [
    ...fields.filter((f) => f.required && values[f.name].trim() === "").map((f) => f.label.toLowerCase()),
    ...(mustChange && fields.every((f) => values[f.name].trim() === (f.value ?? "").trim()) ? ["a change"] : []),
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
      if (error.isStale) onStale?.();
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

  /** Where the keyboard starts: at the first thing still missing. */
  const [first] = useState(() => fields.find((f) => f.required && !values[f.name].trim())?.name);

  const area = cn(control, "h-auto resize-y py-2.5 text-base leading-relaxed");

  return (
    <Dialog
      open
      onClose={close}
      needed={needed}
      failed={failed}
      unsaved={wasKept || unsaved}
      title={title}
      description={about ? <><p className="mt-1 mb-1 font-semibold break-words text-foreground">{about}</p>{description}</> : description}
      footer={
        <>
          <DialogCancel />
          <Button variant={danger ? "danger" : "primary"} onClick={save} disabled={needed.length > 0 || badEmail} loading={busy}>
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
              {f.warn?.(values[f.name]) && <p role="status" className="text-sm text-warning-emphasis">{f.warn(values[f.name])}</p>}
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
